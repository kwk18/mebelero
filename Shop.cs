using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
#if !NET
using System.Web.Script.Serialization;
#endif

namespace Mebelero {
using Row = Dictionary<string, object>;

sealed class Database {
    IntPtr db;
    delegate int Callback(IntPtr data, int count, IntPtr values, IntPtr columns);
    [DllImport("winsqlite3", CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_open(byte[] path, out IntPtr db);
    [DllImport("winsqlite3", CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_exec(IntPtr db, byte[] sql, Callback cb, IntPtr data, out IntPtr error);
    [DllImport("winsqlite3", CallingConvention=CallingConvention.Cdecl)] static extern void sqlite3_free(IntPtr address);

    static byte[] Utf8(string value) { return Encoding.UTF8.GetBytes(value + "\0"); }
    static string Read(IntPtr address) {
        if (address == IntPtr.Zero) return null;
        int size = 0;
        while (Marshal.ReadByte(address, size) != 0) size++;
        var bytes = new byte[size];
        Marshal.Copy(address, bytes, 0, size);
        return Encoding.UTF8.GetString(bytes);
    }
    public Database(string path) {
        if (sqlite3_open(Utf8(path), out db) != 0) throw new IOException("Unable to open database");
        Query("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;");
    }
    public List<Row> Query(string sql) {
        var result = new List<Row>();
        Callback callback = delegate(IntPtr unused, int count, IntPtr values, IntPtr columns) {
            var row = new Row();
            for (int i = 0; i < count; i++) row[Read(Marshal.ReadIntPtr(columns, i * IntPtr.Size))] = Read(Marshal.ReadIntPtr(values, i * IntPtr.Size));
            result.Add(row);
            return 0;
        };
        IntPtr error;
        if (sqlite3_exec(db, Utf8(sql), callback, IntPtr.Zero, out error) != 0) {
            var message = Read(error);
            sqlite3_free(error);
            throw new IOException(message);
        }
        return result;
    }
    public Row One(string sql) { var rows = Query(sql); return rows.Count > 0 ? rows[0] : null; }
    public void Transaction(Action work) {
        Query("BEGIN IMMEDIATE");
        try { work(); Query("COMMIT"); } catch { Query("ROLLBACK"); throw; }
    }
}
sealed class RequestError : Exception {
    public int Status;
    public RequestError(int status, string message) : base(message) { Status = status; }
}

public class Shop {
    readonly Database db;
    readonly string root;
    readonly object gate = new object();
#if NET
    readonly ShopJson json = new ShopJson();
#else
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 12000000 };
#endif
    static string Q(object value) { return "'" + Convert.ToString(value).Replace("\0", "").Replace("'", "''") + "'"; }
    static string S(Row row, string key) { object value; return row != null && row.TryGetValue(key, out value) ? Convert.ToString(value) : ""; }
    static int N(Row row, string key, int min, int max) {
        int number;
        if (!int.TryParse(S(row,key),out number) || number < min || number > max) throw new RequestError(400,"Проверьте значение поля " + key);
        return number;
    }
    static string Required(Row row, string key, int max) {
        var value = S(row,key).Trim();
        if (value.Length == 0 || value.Length > max) throw new RequestError(400,"Заполните поле " + key);
        return value;
    }
    static void Check(bool condition, int status, string message) { if (!condition) throw new RequestError(status,message); }
    static string Token() { var bytes = new byte[32]; using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes); return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant(); }
    static string Hash(string password, string salt) {
#if NET
        return Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(password, Encoding.UTF8.GetBytes(salt), 120000, HashAlgorithmName.SHA1, 32));
#else
        using (var derive = new Rfc2898DeriveBytes(password, Encoding.UTF8.GetBytes(salt), 120000)) return Convert.ToBase64String(derive.GetBytes(32));
#endif
    }

    Shop(string folder) {
        root = folder;
        storage = Environment.GetEnvironmentVariable("MEBELERO_DATA") ?? Path.Combine(root,"data");
        Directory.CreateDirectory(storage);
        db = new Database(Path.Combine(storage,"shop.sqlite"));
        db.Query(@"CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT COLLATE NOCASE UNIQUE, name TEXT, role TEXT, salt TEXT, hash TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),expires TEXT);
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,name TEXT,category TEXT, description TEXT, price INTEGER, image TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS variants(id TEXT PRIMARY KEY,product TEXT REFERENCES products(id), face TEXT,color TEXT, finish TEXT,w INTEGER,h INTEGER,d INTEGER,stock INTEGER CHECK(stock>=0));
CREATE INDEX IF NOT EXISTS variant_product ON variants(product);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users(id), manager INTEGER REFERENCES users(id), tech INTEGER REFERENCES users(id), kind TEXT, title TEXT, status TEXT, paid INTEGER DEFAULT 0, contact TEXT, note TEXT, amount INTEGER DEFAULT 0, quote TEXT DEFAULT '', spec TEXT DEFAULT '', version INTEGER DEFAULT 1, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS order_owner ON orders(owner,id);
CREATE TABLE IF NOT EXISTS contact_requests(order_id INTEGER PRIMARY KEY REFERENCES orders(id),token TEXT NOT NULL UNIQUE,phone TEXT NOT NULL,email TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS order_manager ON orders(manager,id);
CREATE INDEX IF NOT EXISTS order_tech ON orders(tech,id);
CREATE INDEX IF NOT EXISTS orders_status_id ON orders(status,id);
CREATE TABLE IF NOT EXISTS lines(order_id INTEGER REFERENCES orders(id),variant TEXT REFERENCES variants(id),name TEXT,qty INTEGER,price INTEGER,config TEXT,PRIMARY KEY(order_id,variant));
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,order_id INTEGER REFERENCES orders(id),status TEXT,note TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS event_order ON events(order_id,id);
CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY,order_id INTEGER REFERENCES orders(id),name TEXT,mime TEXT,source TEXT,published INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS document_order ON documents(order_id,id);
CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY,order_id INTEGER REFERENCES orders(id),kind TEXT,value TEXT,amount INTEGER,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS revision_order ON revisions(order_id,id);
CREATE TABLE IF NOT EXISTS phones(user_id INTEGER PRIMARY KEY REFERENCES users(id),number TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS order_comments(id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL REFERENCES orders(id),author INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,token TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(order_id,author,token));
CREATE TABLE IF NOT EXISTS comment_mentions(recipient INTEGER REFERENCES users(id),comment_id INTEGER REFERENCES order_comments(id),seen INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(recipient,comment_id));
CREATE INDEX IF NOT EXISTS mention_inbox ON comment_mentions(recipient,seen,comment_id);
CREATE TABLE IF NOT EXISTS comment_reads(reader INTEGER REFERENCES users(id),order_id INTEGER REFERENCES orders(id),through_id INTEGER NOT NULL,PRIMARY KEY(reader,order_id));
CREATE TABLE IF NOT EXISTS order_tags(order_id INTEGER NOT NULL REFERENCES orders(id),normalized TEXT NOT NULL,label TEXT NOT NULL,PRIMARY KEY(order_id,normalized));
CREATE TABLE IF NOT EXISTS document_authors(document INTEGER PRIMARY KEY REFERENCES documents(id),author INTEGER REFERENCES users(id));
CREATE TABLE IF NOT EXISTS approved_specs(order_id INTEGER PRIMARY KEY REFERENCES orders(id),revision INTEGER REFERENCES revisions(id));
CREATE TABLE IF NOT EXISTS order_search(order_id INTEGER PRIMARY KEY REFERENCES orders(id),terms TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS product_drafts(
 id TEXT PRIMARY KEY, author INTEGER NOT NULL REFERENCES users(id), product TEXT UNIQUE REFERENCES products(id),
 name TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL,
 d INTEGER NOT NULL, doors INTEGER NOT NULL, sections INTEGER NOT NULL, design TEXT NOT NULL, layout INTEGER NOT NULL,
 color TEXT NOT NULL, finish TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS draft_author ON product_drafts(author);
CREATE TABLE IF NOT EXISTS draft_assets(draft TEXT REFERENCES product_drafts(id), kind TEXT, mime TEXT, content TEXT, PRIMARY KEY(draft,kind));");
        if (db.One("SELECT id FROM users LIMIT 1") == null) db.Transaction(Seed);
        db.Transaction(delegate{
            foreach(var row in db.Query("SELECT id,title FROM orders WHERE id NOT IN (SELECT order_id FROM order_search)"))
                IndexOrder(int.Parse(S(row,"id")),S(row,"title"));
            foreach(var row in db.Query("SELECT id,spec FROM orders WHERE kind='custom' AND spec<>'' AND id IN (SELECT order_id FROM events WHERE status='production') AND id NOT IN (SELECT order_id FROM approved_specs)")){
                string oid=S(row,"id");
                var rev=db.One("SELECT id FROM revisions WHERE order_id="+oid+" AND kind='spec' AND value="+Q(row["spec"])+" ORDER BY id DESC LIMIT 1");
                if(rev==null)db.Query("INSERT INTO revisions(order_id,kind,value) VALUES("+oid+",'spec',"+Q(row["spec"])+")");
                db.Query("INSERT INTO approved_specs VALUES("+oid+","+(rev==null?"last_insert_rowid()":S(rev,"id"))+")");
            }
        });
        if (db.One("SELECT name FROM migrations WHERE name='veresk_catalog_v1'") == null)
            db.Transaction(ReplaceDemoCatalog);
        InitChoices();
        InitOffice();
        if (db.One("SELECT id FROM documents WHERE order_id=1 AND source='shkaf-m001-render.jpg'") == null &&
            File.Exists(Path.Combine(root,"shkaf-m001-render.jpg")))
            SeedDocument("Лист с 3D-эскизом","image/jpeg","shkaf-m001-render.jpg");
    }
    readonly string storage;
    void InitOffice(){
        db.Query(@"CREATE TABLE IF NOT EXISTS addresses(uid INTEGER PRIMARY KEY REFERENCES users(id),address TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profile_changes(id INTEGER PRIMARY KEY,uid INTEGER NOT NULL,field TEXT,before TEXT,after TEXT,actor TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS profile_changes_user ON profile_changes(uid,id);
CREATE TABLE IF NOT EXISTS office_log(id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL,actor TEXT,detail TEXT,status TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS office_log_created_id ON office_log(created,id);
CREATE TABLE IF NOT EXISTS demo_ids(uid INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS office_origin(log_id INTEGER PRIMARY KEY REFERENCES office_log(id),ip TEXT);
CREATE TABLE IF NOT EXISTS production_transfers(order_id INTEGER PRIMARY KEY REFERENCES orders(id),tech INTEGER NOT NULL REFERENCES users(id));
CREATE VIEW IF NOT EXISTS order_stage_clock AS
 SELECT o.id,o.title,o.status,o.manager,o.tech,o.kind,coalesce((
 SELECT e.created FROM events e WHERE e.order_id=o.id AND e.status=o.status
 AND e.id>coalesce((SELECT max(p.id) FROM events p WHERE p.order_id=o.id AND p.status<>o.status),0)
 ORDER BY e.id LIMIT 1),o.created) AS since FROM orders o;
CREATE TEMP TABLE acting(name TEXT,ip TEXT);
INSERT INTO acting VALUES('Система',NULL);
CREATE TEMP TRIGGER log_origin AFTER INSERT ON office_log WHEN (SELECT ip FROM acting) IS NOT NULL BEGIN INSERT INTO office_origin SELECT NEW.id,ip FROM acting; END;
CREATE TEMP TRIGGER log_event AFTER INSERT ON events BEGIN INSERT INTO office_log(order_id,actor,detail,status) SELECT NEW.order_id,name,NEW.note,NEW.status FROM acting; END;
CREATE TEMP TRIGGER log_comment AFTER INSERT ON order_comments BEGIN INSERT INTO office_log(order_id,actor,detail) SELECT NEW.order_id,name,'Комментарий: '||NEW.body FROM acting; END;
CREATE TEMP TRIGGER log_tag AFTER INSERT ON order_tags BEGIN INSERT INTO office_log(order_id,actor,detail) SELECT NEW.order_id,name,'Добавлена метка: '||NEW.label FROM acting; END;
CREATE TEMP TRIGGER log_untag AFTER DELETE ON order_tags BEGIN INSERT INTO office_log(order_id,actor,detail) SELECT OLD.order_id,name,'Удалена метка: '||OLD.label FROM acting; END;
CREATE TEMP TRIGGER log_doc AFTER INSERT ON documents BEGIN INSERT INTO office_log(order_id,actor,detail) SELECT NEW.order_id,name,'Добавлен файл: '||NEW.name FROM acting; END;
CREATE TEMP TRIGGER log_visibility AFTER UPDATE OF published ON documents WHEN OLD.published<>NEW.published BEGIN INSERT INTO office_log(order_id,actor,detail) SELECT NEW.order_id,name,(CASE NEW.published WHEN 1 THEN 'Опубликован файл: ' ELSE 'Скрыт файл: ' END)||NEW.name FROM acting; END;");
        if(db.One("SELECT name FROM migrations WHERE name='office_log_v1'")==null)db.Transaction(delegate{
            db.Query(@"INSERT INTO office_log(order_id,detail,status,created) SELECT order_id,note,status,created FROM events ORDER BY id;
INSERT INTO office_log(order_id,actor,detail,created) SELECT c.order_id,u.name,'Комментарий: '||c.body,c.created FROM order_comments c JOIN users u ON u.id=c.author;
INSERT INTO demo_ids SELECT id FROM users WHERE email LIKE '%@mebelero.test';
INSERT INTO migrations VALUES('office_log_v1');");
        });
        db.Query(@"INSERT OR IGNORE INTO production_transfers(order_id,tech)
SELECT l.order_id,u.id FROM office_log l JOIN users u ON u.role='tech' AND l.actor=u.name||' · '||u.email
WHERE l.status='production' AND l.detail='Технолог передал заказ в производство'");
        if(Environment.GetEnvironmentVariable("MEBELERO_DEMO")=="0" || db.One("SELECT name FROM migrations WHERE name='office_samples_v1'")!=null)return;
        db.Transaction(delegate{
            string[] names={"Анна Примерова","Илья Образцов","Марина Демина"};
            string[] stages={"new","quoted","review","cancelled","quoted","new"};
            string[] titles={"Шкаф для прихожей","Книжный шкаф","Гардеробная","Стол для кабинета","Шкаф с зеркалом","Шкаф в детскую"};
            for(int i=0;i<names.Length;i++){
                string mail="sample."+Token().Substring(0,8)+"@mebelero.test";
                User(mail,names[i],"client",Token());
                string uid=S(db.One("SELECT id FROM users WHERE email="+Q(mail)),"id");
                db.Query("INSERT INTO demo_ids VALUES("+uid+"); INSERT INTO addresses VALUES("+uid+","+Q("Демо-город, Примерная улица, д. "+(i+1))+")");
                for(int j=i;j<titles.Length;j+=names.Length){
                    string quote=stages[j]=="quoted"||stages[j]=="review"?"Корпус|1|18000":"";
                    db.Query("INSERT INTO orders(owner,manager,tech,title,kind,status,contact,note,quote,amount) SELECT "+uid+",(SELECT min(id) FROM users WHERE role='manager'),(SELECT min(id) FROM users WHERE role='tech'),"+Q(titles[j])+",'custom',"+Q(stages[j])+","+Q(mail)+",'Демонстрационный заказ',"+Q(quote)+","+(quote==""?0:18000));
                    int oid=N(db.One("SELECT last_insert_rowid() AS id"),"id",1,int.MaxValue);
                    IndexOrder(oid,titles[j]);Event(oid,"new","Добавлен демонстрационный заказ");
                    if(quote!=""){db.Query("INSERT INTO revisions(order_id,kind,value,amount) VALUES("+oid+",'quote',"+Q(quote)+",18000)");Event(oid,"quoted","Опубликован демонстрационный расчёт");}
                    if(stages[j]=="review"||stages[j]=="cancelled")Event(oid,stages[j],"Демонстрационный переход");
                }
            }
            db.Query("INSERT INTO migrations VALUES('office_samples_v1')");
        });
    }
    void ProfileChange(object uid,string field,string before,string after){
        if(before!=after)db.Query("INSERT INTO profile_changes(uid,field,before,after,actor) SELECT "+Q(uid)+","+Q(field)+","+Q(before)+","+Q(after)+",name FROM acting");
    }
    static bool IsPhone(string value){
        return System.Text.RegularExpressions.Regex.IsMatch(value,@"^\+?[0-9 ()-]{6,30}$") && System.Text.RegularExpressions.Regex.Replace(value,@"\D","").Length>=7;
    }
    void SetPhone(object uid,string phone){
        phone=phone.Trim();
        Check(phone=="" || IsPhone(phone),400,"Проверьте номер телефона");
        ProfileChange(uid,"Телефон",S(db.One("SELECT number FROM phones WHERE user_id="+Q(uid)),"number"),phone);
        db.Query("INSERT OR REPLACE INTO phones VALUES("+Q(uid)+","+Q(phone)+")");
    }
    static readonly Dictionary<string,string> choiceSeeds=new Dictionary<string,string>{
        {"name","Шкаф|Шкаф-купе|Распашной шкаф|Стол|Кухня|Гардеробная"},
        {"category","Шкафы-купе|Шкафы|Столы|Кухни|Гардеробные"},
        {"color","Кашемир|Графит|Белый|Дуб|Софт Мокко|Софт Светлый|Софт Графит|Лайн Белый|Дуб Сонома"},
        {"finish","Дуб|Мокко|Перламутр|Графит|Белый|ЛДСП 16 мм|МДФ"},
        {"face","Гладкий|Фрезерованный|Зеркальная вставка"},
        {"description","Корпусная мебель по индивидуальным размерам."},
        {"position","Корпус|Фасады|Фурнитура|Сборка|Доставка"},
        {"part","Корпус|Полка|Фасад|Боковина|Задняя стенка|Ручка|Петля"},
        {"dimensions","800 × 2000 × 550|768 × 500 × 16|2000 × 550 × 16"},
        {"comment","Требуется замер|Размеры согласованы|Согласовать с заказчиком"},
        {"reason","Изменились размеры|Замена материала|По просьбе клиента"},
        {"document","Коммерческое предложение|Спецификация|Эскиз|Визуализация|Фото помещения"}
    };
    void InitChoices(){
        db.Transaction(delegate{
            db.Query(@"CREATE TABLE IF NOT EXISTS choices(kind TEXT,value TEXT,normalized TEXT,PRIMARY KEY(kind,normalized));
CREATE TABLE IF NOT EXISTS choice_requests(id INTEGER PRIMARY KEY,kind TEXT,value TEXT,normalized TEXT,author INTEGER REFERENCES users(id),status TEXT DEFAULT 'pending');
CREATE UNIQUE INDEX IF NOT EXISTS pending_choice ON choice_requests(kind,normalized) WHERE status='pending';");
            if(db.One("SELECT name FROM migrations WHERE name='choices_v1'")!=null)return;
            foreach(var pair in choiceSeeds)foreach(var value in pair.Value.Split('|'))AddChoice(pair.Key,value);
            foreach(string key in new[]{"name","category","description","color","finish","face"}){
                string table=key=="name"||key=="category"||key=="description"?"products":"variants";
                foreach(var row in db.Query("SELECT DISTINCT "+key+" AS v FROM "+table))AddChoice(key,S(row,"v"));
            }
            db.Query("INSERT INTO migrations VALUES('choices_v1')");
        });
    }
    void AddChoice(string kind,string value){
        if(value.Trim()!="")db.Query("INSERT OR IGNORE INTO choices VALUES("+Q(kind)+","+Q(value.Trim())+","+Q(value.Trim().ToLowerInvariant())+")");
    }
    bool KnownChoice(string key,string value){
        return db.One("SELECT 1 FROM choices WHERE kind="+Q(key)+" AND normalized="+Q(value.Trim().ToLowerInvariant()))!=null;
    }
    void ValidateChoices(Row body,Row old,params string[] keys){
        foreach(string key in keys)Check(S(body,key)==S(old,key)||KnownChoice(key,S(body,key)),400,"Выберите значение из справочника");
    }
    void ValidateLineChoices(string value,string previous,char separator,params string[] keys){
        var allowed=new HashSet<string>();
        foreach(string row in previous.Split('\n')){
            var cells=row.TrimEnd('\r').Split(separator);
            for(int i=0;i<Math.Min(keys.Length,cells.Length);i++)allowed.Add(i+"|"+cells[i].Trim());
        }
        foreach(string row in value.Split('\n')){
            var cells=row.TrimEnd('\r').Split(separator);
            for(int i=0;i<Math.Min(keys.Length,cells.Length);i++){
                string cell=cells[i].Trim();
                if(keys[i]!=null && cell!="" && !allowed.Contains(i+"|"+cell))
                    Check(KnownChoice(keys[i],cell),400,"Выберите значение строки из справочника");
            }
        }
    }
    void User(string email,string name,string role,string password) {
        string salt = Token();
        db.Query("INSERT INTO users(email,name,role,salt,hash) VALUES("+Q(email)+","+Q(name)+","+Q(role)+","+Q(salt)+","+Q(Hash(password,salt))+")");
    }
    void Seed() {
        User("client@mebelero.test","Демо-клиент","client","mebelero-demo");
        User("manager@mebelero.test","Менеджер","manager","mebelero-demo");
        User("tech@mebelero.test","Технолог","tech","mebelero-demo");
        User("admin@mebelero.test","Администратор","admin","mebelero-demo");
        db.Query(@"INSERT INTO orders(id,owner,manager,tech,kind,title,status,contact,note,amount,quote,spec) VALUES
(1,1,2,3,'custom','Распашной шкаф','new','client@mebelero.test','Шкаф 800 × 2000 × 550 мм. Гладкие фасады Кашемир.',25000,
'Корпус|1|12000
Фасады|2|3500
Фурнитура|1|2500
Сборка|1|3500',
'Корпус — ЛДСП 16 мм, Дуб.\nФасады — Кашемир, 2 шт.\nПолки — 3 шт.\nПетли с доводчиком — 6 шт.\nРучки — 2 шт.');
INSERT INTO events(order_id,status,note) VALUES(1,'new','Создан демонстрационный заказ');");
        db.Query("UPDATE orders SET spec=replace(spec, char(92)||'n', char(10)) WHERE id=1");
        SeedDocument("Коммерческое предложение","application/pdf","predlozhenie-shkaf.pdf");
        SeedDocument("Виды с размерами","application/pdf","eskiz-shkaf-po-osyam.pdf");
        SeedDocument("Объёмный эскиз","application/pdf","eskiz-shkaf.pdf");
        SeedDocument("Комплектация","application/pdf","komplektatsiya-shkaf.pdf");
        SeedDocument("3D-модель шкафа","model/gltf-binary","shkaf-m001.glb");
    }
    void ReplaceDemoCatalog() {
        db.Query(@"UPDATE lines SET variant=NULL WHERE variant IN (SELECT id FROM variants WHERE product IN ('wardrobe','desk'));
DELETE FROM variants WHERE product IN ('wardrobe','desk');
DELETE FROM products WHERE id IN ('wardrobe','desk');
INSERT INTO products(id,name,category,description,price,image) VALUES
('nemi-2-4','Шкаф-купе Неми-2-4','Двухдверные','Компактный двухдверный шкаф-купе с вертикальной фрезеровкой и врезными ручками.',45950,'/media/nemi-2-4.jpg'),
('nemi-3-5','Шкаф-купе Неми-3-5','Трёхдверные','Три раздвижные двери с фигурной фрезеровкой и встроенным доводчиком.',82690,'/media/nemi-3-5.jpg'),
('borden-3-3','Шкаф-купе Борден-3-3 Премиум','Трёхдверные','Три раздвижные двери. Можно подобрать оттенок для каждой двери и цвет профиля.',50800,'/media/borden-3-3.jpg');
INSERT INTO variants VALUES
('n24-base','nemi-2-4','Вертикальная фрезеровка','Софт Мокко','Мокко',1000,1900,450,2),
('n24-light','nemi-2-4','Вертикальная фрезеровка','Софт Светлый','Перламутр',1200,2100,600,0),
('n35-base','nemi-3-5','Фигурная фрезеровка','Софт Мокко','Мокко',1500,1900,450,1),
('b33-base','borden-3-3','Гладкий МДФ','Софт Светлый','Перламутр',1400,1900,450,2);
INSERT INTO migrations VALUES('veresk_catalog_v1');");
    }
    void SeedDocument(string name,string mime,string file) {
        db.Query("INSERT INTO documents(order_id,name,mime,source,published) VALUES(1,"+Q(name)+","+Q(mime)+","+Q(file)+",1)");
    }
    Row Body(HttpListenerRequest request) {
        Check(request.ContentLength64 >= 0 && request.ContentLength64 <= 11000000,413,"Файл или запрос слишком большой");
        try { using(var reader=new StreamReader(request.InputStream,Encoding.UTF8))
#if NET
            return json.ReadRow(reader.ReadToEnd());
#else
            return json.Deserialize<Row>(reader.ReadToEnd()) ?? new Row();
#endif
        }
        catch(ArgumentException) { throw new RequestError(400,"Некорректный запрос"); }
    }
    Row Current(HttpListenerRequest request) {
        var cookie=request.Cookies["msid"];
        return cookie == null ? null : db.One("SELECT u.id,u.email,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.expires>CURRENT_TIMESTAMP AND s.token="+Q(cookie.Value));
    }
    void SignIn(HttpListenerResponse response, Row user) {
        string token=Token();
        db.Query("INSERT INTO sessions VALUES("+Q(token)+","+Q(user["id"])+",datetime('now','+1 day'))");
        response.AppendHeader("Set-Cookie","msid="+token+"; HttpOnly; SameSite=Strict; Path=/");
    }
    object Guide(string role) {
        var sections=new List<object>();
        foreach(string block in File.ReadAllText(Path.Combine(root,"staff-guide.txt"),Encoding.UTF8).Replace("\r","").Trim().Split(new string[]{"\n\n"},StringSplitOptions.RemoveEmptyEntries)){
            string[] lines=block.Trim().Split('\n');
            int end=lines[0].IndexOf(']');
            if(end<=1 || lines[0][0]!='[')continue;
            string scope=lines[0].Substring(1,end-1);
            if(scope=="all" || Array.IndexOf(scope.Split(','),role)>=0)
                sections.Add(new {title=lines[0].Substring(end+1).Trim(),common=scope=="all",lines=new List<string>(lines).GetRange(1,lines.Length-1)});
        }
        return new {sections=sections,flows=Array.FindAll(flows,f=>f.role==role)};
    }
    string Scope(Row user) {
        switch(S(user,"role")) {
            case "admin": return "1=1";
            case "manager": return "manager="+Q(user["id"]);
            case "tech": return "tech="+Q(user["id"]);
            default: return "owner="+Q(user["id"]);
        }
    }
    Row Order(Row user,int id) {
        var order=db.One("SELECT * FROM orders WHERE id="+id+" AND "+Scope(user));
        Check(order != null,404,"Заказ не найден");
        return order;
    }
    void Event(int id,string status,string note) {
        db.Query("INSERT INTO events(order_id,status,note) VALUES("+id+","+Q(status)+","+Q(note)+")");
    }
    void IndexOrder(int id,string title){
        db.Query("INSERT INTO order_search VALUES("+id+","+Q(title.ToLowerInvariant()+" м-"+id.ToString("000"))+")");
    }
    int CreateOrder(Row user,Row body) {
        Check(S(user,"role")=="client",403,"Для оформления войдите в кабинет клиента");
        string kind=S(body,"kind"), contact=Required(body,"contact",180), note=S(body,"note");
        Check(note.Length<=4000,400,"Слишком длинное описание");
        Check(kind=="ready" || kind=="custom",400,"Выберите тип заказа");
        string title=kind=="ready"?"Заказ из каталога":Required(body,"title",150);
        var items=body.ContainsKey("items")?body["items"] as System.Collections.ArrayList:null;
        int id=0;
        db.Transaction(delegate {
            db.Query("INSERT INTO orders(owner,manager,tech,kind,title,status,contact,note) VALUES("+Q(user["id"])+",(SELECT min(id) FROM users WHERE role='manager'),(SELECT min(id) FROM users WHERE role='tech'),"+Q(kind)+","+Q(title)+",'new',"+Q(contact)+","+Q(note)+")");
            id=N(db.One("SELECT last_insert_rowid() AS number"),"number",1,int.MaxValue);
            IndexOrder(id,title);
            if(kind=="ready"){
                Check(items!=null && items.Count>0 && items.Count<=20,400,"Корзина пуста или превышен лимит позиций");
                var seen=new HashSet<string>();
                foreach(var entry in items){
                    var item=entry as Row;
                    Check(item!=null,400,"Некорректная позиция");
                    var variant=Required(item,"variant",80);
                    Check(seen.Add(variant),400,"Объедините одинаковые позиции");
                    int qty=N(item,"qty",1,99);
                    var product=db.One("SELECT v.*,p.name,p.price FROM variants v JOIN products p ON p.id=v.product WHERE p.active=1 AND v.id="+Q(variant));
                    Check(product!=null && N(product,"stock",0,int.MaxValue)>=qty,409,"Товар закончился или изменился остаток");
                    string config=S(product,"w")+" × "+S(product,"h")+" × "+S(product,"d")+" мм, "+S(product,"face")+", "+S(product,"color")+", "+S(product,"finish");
                    db.Query("INSERT INTO lines VALUES("+id+","+Q(variant)+","+Q(product["name"])+","+qty+","+Q(product["price"])+","+Q(config)+")");
                }
                db.Query("UPDATE orders SET amount=(SELECT SUM(qty*price) FROM lines WHERE order_id="+id+") WHERE id="+id);
            }
            Event(id,"new","Заказ создан");
        });
        return id;
    }
    void Stock(int id,bool reserve) {
        foreach(var line in db.Query("SELECT variant,qty FROM lines WHERE order_id="+id)) {
            if (String.IsNullOrEmpty(S(line,"variant"))) {
                Check(!reserve,409,"Позиция снята с продажи. Уточните замену с клиентом");
                continue;
            }
            int qty=N(line,"qty",1,99);
            string key=Q(line["variant"]);
            db.Query("UPDATE variants SET stock=stock"+(reserve?"-":"+")+qty+" WHERE id="+key+(reserve?" AND stock>="+qty:""));
            Check(S(db.One("SELECT changes() AS n"),"n")=="1",409,"Недостаточно товара на складе");
        }
    }
    static List<Row> SpecIssues(string spec){
        var issues=new List<Row>();
        string[] rows=spec.Replace("\r","").Split('\n');
        for(int i=0;i<rows.Length;i++){
            string[] cells=rows[i].Split('\t');
            Array.Resize(ref cells,5);
            string part=(cells[0]??"").Trim();
            Action<int,string> add=(col,msg)=>issues.Add(new Row{{"row",i},{"column",col},{"message",msg}});
            if(part==""){add(0,"Выберите деталь");continue;}
            int qty;
            if(!int.TryParse(cells[2],out qty)||qty<1)add(2,"Укажите целое количество больше нуля");
            if(Array.IndexOf(new[]{"Полка","Корпус","Фасад","Боковина","Задняя стенка"},part)>=0){
                if(String.IsNullOrWhiteSpace(cells[1]))add(1,"Выберите размеры детали");
                if(String.IsNullOrWhiteSpace(cells[3]))add(3,"Выберите материал или отделку");
            }
        }
        return issues;
    }
    sealed class Flow {
        public string action,role,kind,target,label;
        public string[] from;
        public Flow(string action,string role,string kind,string from,string target,string label){
            this.action=action;this.role=role;this.kind=kind;this.from=from.Split(' ');this.target=target;this.label=label;
        }
        public bool Matches(string who, Row order){
            return role==who && (kind=="any" || kind==S(order,"kind")) && Array.IndexOf(from,S(order,"status"))>=0;
        }
    }
    static readonly Flow[] flows={
        new Flow("contacted","manager","contact","new","complete","Отметить контакт состоявшимся"),
        new Flow("quote","manager","custom","new revision quoted","quoted","Опубликовать расчёт"),
        new Flow("approve","client","custom","quoted","review","Согласовать стоимость"),
        new Flow("revision","tech","custom","review","revision","Вернуть на доработку"),
        new Flow("production","tech","custom","review","production","Передать в производство"),
        new Flow("ready","tech","custom","production","ready","Готов к выдаче"),
        new Flow("confirm","manager","ready","new","confirmed","Подтвердить и зарезервировать"),
        new Flow("ready","manager","ready","confirmed","ready","Готов к выдаче"),
        new Flow("delivery","manager","any","ready","delivery","Передать в доставку"),
        new Flow("complete","manager","any","ready delivery","complete","Завершить заказ"),
        new Flow("cancel","manager","any","new quoted review revision confirmed","cancelled","Отменить заказ"),
        new Flow("withdraw","client","custom","review","quoted","Отозвать согласование"),
        new Flow("unreserve","manager","ready","confirmed","new","Снять резерв и вернуть в новые"),
        new Flow("resume","tech","custom","ready","production","Вернуть в производство"),
        new Flow("unship","manager","any","delivery","ready","Вернуть к выдаче"),
        new Flow("unship","admin","any","delivery","ready","Вернуть к выдаче"),
        new Flow("delivery","admin","any","ready","delivery","Передать в доставку"),
        new Flow("cancel","admin","any","new quoted review revision confirmed production ready delivery","cancelled","Отменить заказ")
    };
    void Change(Row user,int id,Row order,Row body) {
        int version=N(body,"version",1,int.MaxValue);
        Check(S(order,"version")==version.ToString(),409,"Заказ уже изменился. Откройте его заново");
        string role=S(user,"role"),status=S(order,"status"),operation=S(body,"action"),next=status,update="",note="";
        bool manager=role=="manager" || role=="admin", tech=role=="tech", custom=S(order,"kind")=="custom";
        Flow selected=Array.Find(flows,f=>f.action==operation && f.Matches(role,order));
        if(operation!="assign" && operation!="paid" && operation!="spec"){
            Check(selected!=null,403,"Действие недоступно для вашей роли или текущего этапа");
            next=selected.target;
        }
        db.Transaction(delegate {
            switch(operation){
                case "quote":
                    string quote=Required(body,"quote",4000);
                    ValidateLineChoices(quote,S(order,"quote"),'|',"position");
                    int total=0;
                    foreach(string line in quote.Split(new[]{'\n'},StringSplitOptions.RemoveEmptyEntries)){
                        var parts=line.Trim().Split('|');
                        int quantity,price;
                        Check(parts.Length==3 && parts[0].Trim().Length>0 && int.TryParse(parts[1],out quantity) && quantity>0 && quantity<=999 && int.TryParse(parts[2],out price) && price>=0 && price<=1000000,400,"Формат расчёта: позиция | количество | цена");
                        long subtotal=(long)int.Parse(parts[1])*int.Parse(parts[2]);
                        Check((long)total+subtotal<=100000000,400,"Слишком большая сумма");
                        total+=(int)subtotal;
                    }
                    Check(total>0,400,"Укажите стоимость");
                    db.Query("INSERT INTO revisions(order_id,kind,value,amount) VALUES("+id+",'quote',"+Q(quote)+","+total+")");
                    update=",quote="+Q(quote)+",amount="+total;
                    note="Опубликован расчёт"; break;
                case "approve":
                    note="Клиент согласовал стоимость"; break;
                case "spec":
                    Check((manager || tech) && custom && (status=="new" || status=="review" || status=="revision" || status=="quoted"),403,"Спецификация закрыта для правок");
                    string spec=Required(body,"spec",12000);
                    ValidateLineChoices(spec,S(order,"spec"),'\t',"part","dimensions",null,"finish","comment");
                    db.Query("INSERT INTO revisions(order_id,kind,value) VALUES("+id+",'spec',"+Q(spec)+")");
                    update=",spec="+Q(spec); note="Обновлена спецификация"; break;
                case "production":
                    Check(S(order,"spec").Trim().Length>0,403,"Нужны согласование и спецификация");
                    Check(SpecIssues(S(order,"spec")).Count==0,400,"Исправьте отмеченные поля и сохраните спецификацию");
                    if(db.One("SELECT id FROM revisions WHERE order_id="+id+" AND kind='spec'")==null)
                        db.Query("INSERT INTO revisions(order_id,kind,value) VALUES("+id+",'spec',"+Q(S(order,"spec"))+")");
                    db.Query("INSERT OR REPLACE INTO approved_specs SELECT "+id+",max(id) FROM revisions WHERE order_id="+id+" AND kind='spec'");
                    db.Query("INSERT OR REPLACE INTO production_transfers VALUES("+id+","+Q(user["id"])+")");
                    note="Технолог передал заказ в производство"; break;
                case "revision":
                    note=Required(body,"reason",1000); break;
                case "unreserve":
                    Stock(id,false); note=selected.label; break;
                case "withdraw":
                case "resume":
                case "unship":
                    note=selected.label; break;
                case "confirm":
                    Stock(id,true); note="Остаток зарезервирован"; break;
                case "ready":
                case "delivery":
                    note="Обновлён этап заказа"; break;
                case "complete":
                    note="Заказ выполнен"; break;
                case "contacted":
                    note="Менеджер связался с посетителем"; break;
                case "cancel":
                    if(!custom && status!="new") Stock(id,false);
                    note=Required(body,"reason",1000); break;
                case "paid":
                    Check(manager && status!="cancelled" && S(order,"kind")!="contact",403,"Отметка оплаты недоступна");
                    update=",paid=1"; note="Получены наличные"; break;
                case "assign":
                    Check(role=="admin",403,"Назначение доступно администратору");
                    int managerId=N(body,"manager",1,int.MaxValue),techId=N(body,"tech",1,int.MaxValue);
                    Check(db.One("SELECT id FROM users WHERE id="+managerId+" AND role='manager'")!=null && db.One("SELECT id FROM users WHERE id="+techId+" AND role='tech'")!=null,400,"Выберите сотрудников");
                    update=",manager="+managerId+",tech="+techId; note="Назначены ответственные"; break;
                default: throw new RequestError(400,"Неизвестное действие");
            }
            db.Query("UPDATE orders SET status="+Q(next)+",version=version+1"+update+" WHERE id="+id);
            Event(id,next,note);
        });
    }
    object Api(HttpListenerContext ctx,string[] parts) {
        var req=ctx.Request;
        string path=req.Url.AbsolutePath, method=req.HttpMethod;
        var user=Current(req);
        bool demo=Environment.GetEnvironmentVariable("MEBELERO_DEMO")!="0";
        if(!demo && user!=null && (S(user,"email").EndsWith("@mebelero.test",StringComparison.OrdinalIgnoreCase)||db.One("SELECT uid FROM demo_ids WHERE uid="+Q(user["id"]))!=null))user=null;
        if(method=="POST")db.Query("UPDATE acting SET name="+Q(user==null?"Посетитель":S(user,"name")+" · "+S(user,"email"))+",ip="+(req.RemoteEndPoint==null?"NULL":Q(req.RemoteEndPoint.Address.ToString())));
        if(path=="/api/settings")return new {demo=demo};
        if(path=="/api/contact-requests" && method=="POST"){
            var b=Body(req);string phone=Required(b,"phone",30),email=Required(b,"email",160),note=S(b,"comment").Trim(),token=Required(b,"token",36);
            Guid nonce;
            Check(Guid.TryParseExact(token,"D",out nonce) && IsPhone(phone) && System.Text.RegularExpressions.Regex.IsMatch(email,@"^[^@\s]+@[^@\s]+\.[^@\s]+$") && note.Length<=2000,400,"Проверьте телефон, email и длину комментария");
            db.Transaction(delegate{
                if(db.One("SELECT order_id FROM contact_requests WHERE token="+Q(token))!=null)return;
                var manager=db.One("SELECT id FROM users WHERE role='manager'"+(demo?"":" AND id NOT IN (SELECT uid FROM demo_ids)")+" ORDER BY id LIMIT 1");
                Check(manager!=null,503,"Сейчас нет доступного менеджера. Попробуйте позже");
                db.Query("INSERT INTO orders(manager,kind,title,status,contact,note) VALUES("+Q(manager["id"])+",'contact','Заявка на контакт','new',"+Q(phone)+","+Q(note)+")");
                int oid=N(db.One("SELECT last_insert_rowid() id"),"id",1,int.MaxValue);
                db.Query("INSERT INTO contact_requests VALUES("+oid+","+Q(token)+","+Q(phone)+","+Q(email)+")");
                IndexOrder(oid,"Заявка на контакт");Event(oid,"new","Поступила заявка на контакт");
            });return true;
        }
        if(path=="/api/choices" && method=="GET")return db.Query("SELECT kind,value FROM choices ORDER BY kind,value");
        if(path=="/api/choice-requests" && method=="POST"){
            Check(user!=null,401,"Войдите как сотрудник");
            Check(S(user,"role")=="admin"||S(user,"role")=="manager"||S(user,"role")=="tech",403,"Предлагать варианты могут сотрудники");
            var b=Body(req);string key=Required(b,"kind",40),value=Required(b,"value",key=="description"?600:key=="name"?100:80);
            Check(choiceSeeds.ContainsKey(key) && value.IndexOfAny(new[]{'|','\t','\n','\r','\0'})<0,400,"Проверьте значение");
            Check(!KnownChoice(key,value),409,"Такое значение уже доступно");
            db.Query("INSERT OR IGNORE INTO choice_requests(kind,value,normalized,author) VALUES("+Q(key)+","+Q(value)+","+Q(value.ToLowerInvariant())+","+(user==null?"NULL":Q(user["id"]))+")");return true;
        }
        if(path=="/api/products" && method=="GET"){
            var products=db.Query(@"SELECT p.*,d.doors,d.sections,d.design,d.layout,
 CASE WHEN EXISTS(SELECT 1 FROM draft_assets a WHERE a.draft=d.id AND a.kind='model') THEN '/api/draft-media/'||d.id||'/model' ELSE '' END AS model
 FROM products p LEFT JOIN product_drafts d ON d.product=p.id WHERE p.active=1 ORDER BY p.rowid");
            var variantsByProduct=new Dictionary<string,List<Row>>();
            foreach(var product in products){
                var variants=new List<Row>();
                product["variants"]=variants;
                variantsByProduct.Add(S(product,"id"),variants);
            }
            foreach(var variant in db.Query(@"SELECT v.* FROM variants v JOIN products p ON p.id=v.product
 WHERE p.active=1 ORDER BY v.product,v.id")){
                variantsByProduct[S(variant,"product")].Add(variant);
            }
            return products;
        }
        if(parts.Length==4 && parts[1]=="draft-media" && method=="GET"){
            var asset=db.One(@"SELECT a.content,a.mime,d.author,p.active FROM draft_assets a
 JOIN product_drafts d ON d.id=a.draft LEFT JOIN products p ON p.id=d.product
 WHERE a.draft="+Q(parts[2])+" AND a.kind="+Q(parts[3]));
            Check(asset!=null && (S(asset,"active")=="1" || S(user,"role")=="admin" || (S(user,"role")=="tech" && S(user,"id")==S(asset,"author"))),404,"Файл не найден");
            if(parts[3]=="model")ctx.Response.AppendHeader("Content-Disposition","attachment; filename=wardrobe.glb");
            Send(ctx,Convert.FromBase64String(S(asset,"content")),S(asset,"mime"));
            return null;
        }
        if(path=="/api/me" && method=="GET"){
            if(user!=null)user["phone"]=S(db.One("SELECT number FROM phones WHERE user_id="+Q(user["id"])),"number");
            return user;
        }
        if(path=="/api/login" && method=="POST") {
            var body=Body(req);
            var account=db.One("SELECT * FROM users WHERE email="+Q(Required(body,"email",160)));
            string pass=Required(body,"password",128);
            Check(account!=null && S(account,"hash")==Hash(pass,S(account,"salt")),401,"Неверный email или пароль");
            Check(demo || (!S(account,"email").EndsWith("@mebelero.test",StringComparison.OrdinalIgnoreCase)&&db.One("SELECT uid FROM demo_ids WHERE uid="+Q(account["id"]))==null),403,"Демонстрационный доступ отключён");
            SignIn(ctx.Response,account); return true;
        }
        if(path=="/api/register" && method=="POST"){
            var body=Body(req); string email=Required(body,"email",160),pass=Required(body,"password",128);
            Check(email.IndexOf('@')>0 && pass.Length>=8,400,"Проверьте email и пароль от 8 символов");
            Check(db.One("SELECT id FROM users WHERE email="+Q(email))==null,409,"Email уже зарегистрирован");
            User(email,Required(body,"name",120),"client",pass);
            SignIn(ctx.Response,db.One("SELECT id FROM users WHERE email="+Q(email))); return true;
        }
        if(path=="/api/logout" && method=="POST"){
            if(req.Cookies["msid"]!=null)db.Query("DELETE FROM sessions WHERE token="+Q(req.Cookies["msid"].Value));
            ctx.Response.AppendHeader("Set-Cookie","msid=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/"); return true;
        }

        Check(user!=null,401,"Пожалуйста, войдите в кабинет");
        string role=S(user,"role");
        if((path=="/api/admin/analytics" || path=="/api/admin/overdue") && method=="GET"){
            Check(role=="admin",403,"Аналитика доступна администратору");
            if(path=="/api/admin/overdue")return db.Query("SELECT id,title,since FROM order_stage_clock WHERE status='new' AND since<datetime('now','-1 day') ORDER BY since,id");
            return new {
                managers=db.Query(@"SELECT u.id,u.name,u.email,count(o.id) total,count(CASE WHEN o.status NOT IN ('complete','cancelled') THEN 1 END) active FROM users u LEFT JOIN orders o ON o.manager=u.id WHERE u.role='manager' GROUP BY u.id ORDER BY active DESC,u.name"),
                techs=db.Query(@"SELECT u.id,u.name,u.email,(SELECT count(*) FROM orders WHERE tech=u.id AND status NOT IN ('complete','cancelled')) active,(SELECT count(*) FROM production_transfers WHERE tech=u.id) produced FROM users u WHERE u.role='tech' ORDER BY produced DESC,u.name"),
                unknown=db.One("SELECT count(DISTINCT order_id) n FROM events WHERE status='production' AND order_id NOT IN (SELECT order_id FROM production_transfers)")["n"],
                orders=db.Query(@"SELECT c.id,c.title,c.status,c.since,c.manager manager_id,c.tech tech_id,p.tech producer_id,m.name manager,t.name tech,max(0,strftime('%s','now')-strftime('%s',c.since)) seconds FROM order_stage_clock c LEFT JOIN users m ON m.id=c.manager LEFT JOIN users t ON t.id=c.tech LEFT JOIN production_transfers p ON p.order_id=c.id ORDER BY c.since,c.id")
            };
        }
        if(path=="/api/notifications"){
            Check(role!="client",403,"Доступ сотрудникам");
            if(method=="POST"){
                int cid=N(Body(req),"comment",1,int.MaxValue);
                db.Query("UPDATE comment_mentions SET seen=1 WHERE recipient="+Q(user["id"])+" AND comment_id="+cid);return true;
            }
            return db.Query("SELECT c.id,c.order_id,c.created,u.name,("+Scope(user)+") can_open FROM comment_mentions m JOIN order_comments c ON c.id=m.comment_id JOIN users u ON u.id=c.author JOIN orders ON orders.id=c.order_id WHERE m.seen=0 AND m.recipient="+Q(user["id"])+" ORDER BY c.id DESC");
        }
        if((path=="/api/guide" || path=="/api/help") && method=="GET"){
            Check(role=="manager" || role=="tech" || role=="admin",403,"Раздел для сотрудников");
            return Guide(role);
        }
        if(path=="/api/profile"){
            Check(role=="client",403,"Доступ клиента");
            object uid=user["id"];
            var profile=db.One("SELECT u.name,u.email,coalesce(p.number,'') phone,coalesce(a.address,'') address FROM users u LEFT JOIN phones p ON p.user_id=u.id LEFT JOIN addresses a ON a.uid=u.id WHERE u.id="+Q(uid));
            if(method=="GET")return new {profile=profile,history=db.Query("SELECT field,before,after,actor,created FROM profile_changes WHERE uid="+Q(uid)+" ORDER BY id DESC"),orders=db.Query("SELECT id FROM orders WHERE owner="+Q(uid)+" ORDER BY id DESC")};
            if(method=="POST"){
                var b=Body(req);string email=Required(b,"email",160),name=Required(b,"name",120),address=S(b,"address").Trim();
                Check(System.Text.RegularExpressions.Regex.IsMatch(email,@"^[^@\s]+@[^@\s]+\.[^@\s]+$") && address.Length<=400,400,"Проверьте email и адрес");
                if(email!=S(profile,"email")){
                    var secret=db.One("SELECT hash,salt FROM users WHERE id="+Q(uid));
                    Check(Hash(Required(b,"password",128),S(secret,"salt"))==S(secret,"hash"),403,"Для смены email укажите текущий пароль");
                    Check(db.One("SELECT id FROM users WHERE email="+Q(email)+" AND id<>"+Q(uid))==null,409,"Email уже используется");
                }
                db.Transaction(delegate{
                    ProfileChange(uid,"Имя",S(profile,"name"),name);ProfileChange(uid,"Email",S(profile,"email"),email);ProfileChange(uid,"Адрес",S(profile,"address"),address);SetPhone(uid,S(b,"phone"));
                    db.Query("UPDATE users SET name="+Q(name)+",email="+Q(email)+" WHERE id="+Q(uid)+"; INSERT OR REPLACE INTO addresses VALUES("+Q(uid)+","+Q(address)+")");
                });return true;
            }
        }
        if(path=="/api/office/orders" && method=="GET"){
            Check(role=="admin"||role=="manager",403,"Доступ администратора и менеджера");
            int page;if(!int.TryParse(req.QueryString["page"],out page)||page<1||page>1000000)page=1;
            string filter=req.QueryString["status"]??"",where=filter==""?"1=1":"status="+Q(filter);
            return new {rows=db.Query("SELECT id,title,status,kind,("+Scope(user)+") can_open FROM orders WHERE "+where+" ORDER BY id DESC LIMIT 50 OFFSET "+((page-1)*50)), total=db.One("SELECT count(*) n FROM orders WHERE "+where)["n"]};
        }
        if(path=="/api/office" && method=="GET"){
            Check(role=="admin"||role=="manager",403,"Доступ администратора и менеджера");
            int page; if(!int.TryParse(req.QueryString["page"],out page)||page<1||page>1000000)page=1;
            return new {counts=db.Query("SELECT status,count(*) n FROM orders GROUP BY status"),
                clients=db.Query(@"SELECT u.id,u.name,u.email,p.number phone,a.address,(SELECT group_concat(id) FROM orders WHERE owner=u.id) AS orders FROM users u LEFT JOIN phones p ON p.user_id=u.id LEFT JOIN addresses a ON a.uid=u.id WHERE u.role='client' ORDER BY u.name"),
                logs=db.Query("SELECT l.*,o.title,src.ip FROM office_log l JOIN orders o ON o.id=l.order_id LEFT JOIN office_origin src ON src.log_id=l.id ORDER BY l.created DESC,l.id DESC LIMIT 50 OFFSET "+((page-1)*50)),total=db.One("SELECT count(*) n FROM office_log")["n"]};
        }
        if(path=="/api/me/phone" && method=="POST"){var b=Body(req);db.Transaction(delegate{SetPhone(user["id"],S(b,"phone"));});return true;}
        if(path=="/api/admin/choices"){
            Check(role=="admin",403,"Доступ администратора");
            if(method=="GET")return db.Query("SELECT r.id,r.kind,r.value,r.status,u.name AS author FROM choice_requests r LEFT JOIN users u ON u.id=r.author ORDER BY r.status='pending' DESC,r.id DESC");
            if(method=="POST"){
                var b=Body(req);int rid=N(b,"id",1,int.MaxValue);string decision=S(b,"status");
                Check(decision=="approved"||decision=="rejected",400,"Выберите решение");
                db.Transaction(delegate{
                    var r=db.One("SELECT kind,value FROM choice_requests WHERE id="+rid+" AND status='pending'");
                    Check(r!=null,409,"Заявка уже обработана");
                    if(decision=="approved")AddChoice(S(r,"kind"),S(r,"value"));
                    db.Query("UPDATE choice_requests SET status="+Q(decision)+" WHERE id="+rid);
                });return true;
            }
        }
        if(parts.Length>=2 && parts[1]=="drafts")return DraftApi(req,parts,user,role);
        if(path=="/api/admin" && role=="admin") {
            if(method=="GET") return new {users=db.Query("SELECT id,name,email,role FROM users WHERE role<>'client' ORDER BY id"),products=db.Query("SELECT * FROM products ORDER BY rowid"),variants=db.Query("SELECT * FROM variants ORDER BY product,id")};
            if(method=="POST"){
                var b=Body(req);
                switch(S(b,"action")){
                    case "stock":
                        db.Query("UPDATE variants SET stock="+N(b,"stock",0,9999)+" WHERE id="+Q(Required(b,"id",80))); break;
                    case "product":
                        ValidateChoices(b,db.One("SELECT * FROM products WHERE id="+Q(S(b,"id"))),"name","category","description");
                        db.Query("UPDATE products SET name="+Q(Required(b,"name",100))+",category="+Q(Required(b,"category",80))+",price="+N(b,"price",1,10000000)+",description="+Q(Required(b,"description",600))+",active="+N(b,"active",0,1)+" WHERE id="+Q(Required(b,"id",80))); break;
                    case "new-product":
                        ValidateChoices(b,null,"name","category","description");
                        string productId=Token().Substring(0,12), image=Required(b,"image",80);
                        Check(image=="nemi-2-4.jpg" || image=="nemi-3-5.jpg" || image=="borden-3-3.jpg" || image=="project.jpg",400,"Выберите изображение");
                        db.Transaction(delegate {
                            db.Query("INSERT INTO products(id,name,category,description,price,image) VALUES("+Q(productId)+","+Q(Required(b,"name",100))+","+Q(Required(b,"category",80))+","+Q(Required(b,"description",600))+","+N(b,"price",1,10000000)+","+Q("/media/"+image)+")");
                            AddVariant(productId,b);
                        });
                        break;
                    case "variant":
                        AddVariant(Required(b,"id",80),b); break;
                    case "staff":
                        string staffRole=S(b,"role"),email=Required(b,"email",160),password=Required(b,"password",128);
                        Check((staffRole=="manager" || staffRole=="tech" || staffRole=="admin") && email.IndexOf('@')>0 && password.Length>=8,400,"Проверьте поля сотрудника");
                        Check(db.One("SELECT id FROM users WHERE email="+Q(email))==null,409,"Email уже зарегистрирован");
                        User(email,Required(b,"name",120),staffRole,password); break;
                    default: throw new RequestError(400,"Неизвестное действие");
                }
                return true;
            }
        }
        if(path=="/api/order-filters" && method=="GET"){
            Check(role!="client",403,"Доступ сотрудникам");
            string scope=Scope(user);
            return new {
                people=db.Query("SELECT DISTINCT u.id,u.name,u.role,u.email FROM orders JOIN users u ON u.id IN (orders.manager,orders.tech) WHERE "+scope+" ORDER BY u.name,u.email"),
                tags=db.Query("SELECT DISTINCT t.normalized,t.label FROM orders JOIN order_tags t ON t.order_id=orders.id WHERE "+scope+" ORDER BY t.label")
            };
        }
        if(path=="/api/orders"){
            if(method=="GET"){
                string where=Scope(user),stage=req.QueryString["status"],term="";
                if(req.QueryString["tasks"]=="1"){
                    Check(role=="manager",403,"Очередь менеджера");
                    where+=" AND (status='new' OR (kind='custom' AND status='revision'))";
                }
                var filters=new System.Collections.Specialized.NameValueCollection();
                foreach(string part in req.Url.Query.TrimStart('?').Split('&')){
                    if(part.Length==0)continue; string[] pair=part.Split(new char[]{'='},2);
                    filters[WebUtility.UrlDecode(pair[0])]=pair.Length==2?WebUtility.UrlDecode(pair[1]):"";
                }
                string view=filters["view"]??"";
                foreach(string key in filters.AllKeys)if(key!="page")Check(role!="client",403,"Поиск доступен сотрудникам");
                if(view=="mine"){
                    Check(role=="manager" || role=="tech",403,"Фильтр назначений для менеджера и технолога");
                    where+=" AND "+role+"="+Q(user["id"]);
                }
                if(view=="board")where+=" AND (status NOT IN ('complete','cancelled') OR EXISTS(SELECT 1 FROM order_stage_clock c WHERE c.id=orders.id AND (min(date(c.since,'+1 month'),date(c.since,'start of month','+2 months','-1 day'))||' '||time(c.since))>CURRENT_TIMESTAMP))";
                foreach(string key in new string[]{"manager","tech","kind","paid"})
                    if(!String.IsNullOrEmpty(filters[key]))where+=" AND "+key+"="+Q(filters[key]);
                if(!String.IsNullOrEmpty(filters["tag"]))where+=" AND EXISTS(SELECT 1 FROM order_tags WHERE order_id=orders.id AND normalized="+Q(filters["tag"])+")";
                foreach(string key in new string[]{"from","to"}){
                    string value=filters[key]; if(String.IsNullOrEmpty(value))continue;
                    DateTime day;
                    Check(DateTime.TryParseExact(value,"yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.None,out day),400,"Проверьте дату");
                    where+=key=="from"?" AND created>="+Q(value):" AND created<="+Q(value+" 23:59:59");
                }
                Check(String.IsNullOrEmpty(filters["from"]) || String.IsNullOrEmpty(filters["to"]) || String.CompareOrdinal(filters["from"],filters["to"])<=0,400,"Начальная дата позже конечной");
                term=(filters["q"]??"").Trim();
                if(!String.IsNullOrEmpty(stage))where+=" AND status="+Q(stage);
                if(term.Length>0){
                    Check(term.Length<=100,400,"Слишком длинный запрос");
                    where+=" AND EXISTS(SELECT 1 FROM order_search WHERE order_id=orders.id AND instr(terms,"+Q(term.ToLowerInvariant())+")>0)";
                }
                string team=role=="client"?"":@",(SELECT name FROM users WHERE id=orders.owner) AS client_name,
(SELECT name FROM users WHERE id=orders.manager) AS manager_name,(SELECT name FROM users WHERE id=orders.tech) AS tech_name,
(SELECT group_concat(label,char(31)) FROM order_tags WHERE order_id=orders.id) AS tags";
                if(role!="client")team+=",(SELECT count(*) FROM order_comments c WHERE c.order_id=orders.id AND c.author<>"+Q(user["id"])+" AND c.id>coalesce((SELECT through_id FROM comment_reads WHERE reader="+Q(user["id"])+" AND order_id=orders.id),0)) unread";
                string query="SELECT id,title,kind,status,created,paid"+(role=="tech"?"":",amount")+team+" FROM orders WHERE "+where+" ORDER BY id DESC";
                int page;
                if(int.TryParse(req.QueryString["page"],out page)){
                    Check(page>=1 && page<=10000000,400,"Неверная страница");
                    return new {rows=db.Query(query+" LIMIT 25 OFFSET "+((page-1)*25)),total=db.One("SELECT count(*) AS n FROM orders WHERE "+where)["n"]};
                }
                return db.Query(query);
            }
            if(method=="POST")return new {id=CreateOrder(user,Body(req))};
        }
        int id=0;
        Check(parts.Length>=3 && parts[1]=="orders" && int.TryParse(parts[2],out id) && id>0,404,"Страница не найдена");
        var order=Order(user,id);
        if(parts.Length==4 && parts[3]=="spec-check" && method=="POST"){
            Check(role!="client" && S(order,"kind")=="custom",403,"Доступно команде заказа");
            var raw=S(Body(req),"spec");Check(raw.Length<=12000,400,"Спецификация слишком длинная");
            return SpecIssues(raw);
        }
        if(parts.Length==4 && parts[3]=="read-comments" && method=="POST"){
            Check(role!="client",403,"Доступ сотрудникам");
            int cid=N(Body(req),"through",1,int.MaxValue);
            Check(db.One("SELECT id FROM order_comments WHERE order_id="+id+" AND id="+cid)!=null,400,"Комментарий не найден");
            db.Transaction(delegate{
                db.Query("INSERT OR IGNORE INTO comment_reads VALUES("+Q(user["id"])+","+id+",0); UPDATE comment_reads SET through_id=max(through_id,"+cid+") WHERE reader="+Q(user["id"])+" AND order_id="+id);
                db.Query("UPDATE comment_mentions SET seen=1 WHERE recipient="+Q(user["id"])+" AND comment_id IN (SELECT id FROM order_comments WHERE order_id="+id+" AND id<="+cid+")");
            });return true;
        }
        if(parts.Length==4 && method=="POST" && (parts[3]=="comments" || parts[3]=="tags" || parts[3]=="phone")){
            Check(role!="client",403,"Доступно команде заказа");
            var b=Body(req);
            if(parts[3]=="comments"){
                string message=Required(b,"body",4000),token=Required(b,"token",80);
                db.Transaction(delegate{
                    if(db.One("SELECT id FROM order_comments WHERE order_id="+id+" AND author="+Q(user["id"])+" AND token="+Q(token))!=null)return;
                    db.Query("INSERT INTO order_comments(order_id,author,body,token) VALUES("+id+","+Q(user["id"])+","+Q(message)+","+Q(token)+")");
                    string cid=S(db.One("SELECT last_insert_rowid() id"),"id");
                    if(!message.Contains("@"))return;
                    var staff=db.Query("SELECT id,name,email FROM users WHERE role IN ('manager','tech','admin')");
                    foreach(var person in staff){
                        if(S(person,"id")==S(user,"id"))continue;
                        string name=S(person,"name"),email=S(person,"email");
                        bool unique=staff.FindAll(p=>String.Equals(S(p,"name"),name,StringComparison.OrdinalIgnoreCase)).Count==1;
                        string pattern=@"(?<![\w@])@(?:"+System.Text.RegularExpressions.Regex.Escape(email)+(unique?"|"+System.Text.RegularExpressions.Regex.Escape(name):"") + @")(?![\w@+\-]|\.[\w])";
                        if(System.Text.RegularExpressions.Regex.IsMatch(message,pattern,System.Text.RegularExpressions.RegexOptions.IgnoreCase))
                            db.Query("INSERT INTO comment_mentions(recipient,comment_id) VALUES("+Q(person["id"])+","+cid+")");
                    }
                });
            }else if(parts[3]=="phone"){
                Check(role=="admin",403,"Доступ администратора");
                string slot=S(b,"slot");
                Check(slot=="owner"||slot=="manager"||slot=="tech",400,"Выберите участника");
                Check(S(order,slot)!="" && S(b,"uid")==S(order,slot),409,"Состав участников изменился");
                db.Transaction(delegate{
                    string before=S(db.One("SELECT number FROM phones WHERE user_id="+Q(order[slot])),"number");
                    SetPhone(order[slot],S(b,"phone"));
                    if(before!=S(b,"phone").Trim())db.Query("INSERT INTO office_log(order_id,actor,detail) SELECT "+id+",name,"+Q("Изменён телефон участника: "+(slot=="owner"?"клиент":slot=="manager"?"менеджер":"технолог"))+" FROM acting");
                });
            }else{
                string label=Required(b,"label",80);
                foreach(char c in label)Check(!Char.IsControl(c),400,"Метка должна занимать одну строку");
                string key=Q(label.ToLowerInvariant());
                if(S(b,"action")=="remove")db.Query("DELETE FROM order_tags WHERE order_id="+id+" AND normalized="+key);
                else {Check(S(b,"action")=="add",400,"Выберите действие");db.Query("INSERT OR IGNORE INTO order_tags VALUES("+id+","+key+","+Q(label)+")");}
            }
            return true;
        }
        if(parts.Length==3 && method=="GET"){
            if(S(order,"kind")=="contact")order["guest"]=db.One("SELECT phone,email FROM contact_requests WHERE order_id="+id);
            order["workflow"]=Array.FindAll(flows,f=>f.kind==S(order,"kind") || (f.kind=="any" && (S(order,"kind")!="contact" || f.action=="cancel")));
            order["actions"]=Array.FindAll(flows,f=>f.Matches(role,order) && (f.action!="production" || S(order,"spec").Trim()!=""));
            if(role=="tech"){order.Remove("quote");order.Remove("amount");}
            if(role=="client"){order.Remove("spec"); if(S(order,"status")=="new" && S(order,"kind")=="custom"){order.Remove("quote");order.Remove("amount");}}
            order["events"]=db.Query("SELECT status,note,created FROM events WHERE order_id="+id+" ORDER BY id DESC");
            order["lines"]=db.Query("SELECT name,qty,config"+(role=="tech"?"":",price")+" FROM lines WHERE order_id="+id);
            order["documents"]=db.Query("SELECT d.id,name,mime,published,a.author AS uploader,source='predlozhenie-shkaf.pdf' AS sample FROM documents d LEFT JOIN document_authors a ON a.document=d.id WHERE order_id="+id+(role=="client"?" AND (published=1 OR a.author="+Q(user["id"])+")":"")+" ORDER BY d.id");
            order["revisions"]=db.Query("SELECT id,kind,created,amount FROM revisions WHERE order_id="+id+RevisionScope(role,id)+" ORDER BY id DESC");
            if(role=="admin")order["staff"]=db.Query("SELECT id,name,role FROM users WHERE role IN ('manager','tech') ORDER BY id");
            if(role!="client"){
                if(S(order,"kind")=="custom"){
                    order["spec_issues"]=SpecIssues(S(order,"spec"));
                    order["spec_versions"]=db.Query("SELECT id,value FROM revisions WHERE kind='spec' AND order_id="+id+" ORDER BY id DESC");
                }
                var people=db.Query("SELECT u.id,u.role,u.name,u.email,p.number AS phone FROM users u LEFT JOIN phones p ON p.user_id=u.id WHERE u.id IN ("+Q(order["owner"])+","+Q(order["manager"])+","+Q(order["tech"])+")");
                order["participants"]=people;
                order["mentionable"]=db.Query("SELECT name,email FROM users WHERE role IN ('manager','tech','admin') AND id<>"+Q(user["id"])+" ORDER BY name,email");
                order["comments"]=db.Query("SELECT c.id,u.name,u.role,c.body,c.created,(c.author<>"+Q(user["id"])+" AND c.id>coalesce((SELECT through_id FROM comment_reads WHERE reader="+Q(user["id"])+" AND order_id="+id+"),0)) unread FROM order_comments c JOIN users u ON u.id=c.author WHERE c.order_id="+id+" ORDER BY c.id DESC");
                order["tags"]=db.Query("SELECT label FROM order_tags WHERE order_id="+id+" ORDER BY normalized");
            }
            return order;
        }
        if(parts.Length==3 && method=="POST"){Change(user,id,order,Body(req));return true;}
        int revision;
        if(parts.Length==5 && parts[3]=="pdf" && method=="GET" && int.TryParse(parts[4],out revision)){
            var snapshot=db.One("SELECT * FROM revisions WHERE order_id="+id+" AND id="+revision+RevisionScope(role,id));
            Check(snapshot!=null,404,"Версия не найдена");
            ctx.Response.AppendHeader("Content-Disposition","inline; filename=order-"+id+"-v"+revision+".pdf");
            Send(ctx,RevisionPdf.Create(id,S(order,"title"),S(snapshot,"kind"),revision,S(snapshot,"value"),S(snapshot,"amount"),S(snapshot,"created")),"application/pdf");return null;
        }
        if(parts.Length==4 && parts[3]=="docs" && method=="POST"){
            var b=Body(req);
            bool clientUpload=role=="client" && S(order,"kind")=="custom";
            Check(role=="manager" || role=="admin" || role=="tech" || clientUpload,403,"Доступ запрещён");
            string name=Required(b,"name",120),mime=Required(b,"mime",80);
            Check(mime=="application/pdf" || mime=="image/jpeg" || mime=="image/png" || mime=="model/gltf-binary",400,"Допустимы PDF, JPG, PNG и GLB");
            byte[] bytes;
            try{bytes=Convert.FromBase64String(Required(b,"base64",10000000));}catch(FormatException){throw new RequestError(400,"Некорректный файл");}
            Check(bytes.Length>8 && bytes.Length<=7500000,413,"Размер файла до 7,5 МБ");
            string key=Token()+".upload";
            string file=Path.Combine(storage,key);
            File.WriteAllBytes(file,bytes);
            try { db.Transaction(delegate {db.Query("INSERT INTO documents(order_id,name,mime,source,published) VALUES("+id+","+Q(name)+","+Q(mime)+","+Q(key)+","+(!clientUpload && S(b,"publish")=="1"?"1":"0")+")");db.Query("INSERT INTO document_authors VALUES(last_insert_rowid(),"+Q(user["id"])+")");}); }
            catch { File.Delete(file); throw; }
            return true;
        }
        int docId;
        if(parts.Length==5 && parts[3]=="docs" && int.TryParse(parts[4],out docId)){
            var doc=db.One("SELECT * FROM documents WHERE order_id="+id+" AND id="+docId+(role=="client"?" AND (published=1 OR id IN (SELECT document FROM document_authors WHERE author="+Q(user["id"])+"))":""));
            Check(doc!=null,404,"Документ не найден");
            if(method=="POST"){
                Check(role!="client",403,"Доступ запрещён");
                var b=Body(req);
                db.Query("UPDATE documents SET published="+N(b,"published",0,1)+" WHERE id="+docId);return true;
            }
            var source=S(doc,"source");
            var local=Path.Combine(source.EndsWith(".upload")?storage:root,source);
            Check(File.Exists(local),404,"Файл не найден");
            Send(ctx,File.ReadAllBytes(local),S(doc,"mime"));
            return null;
        }
        throw new RequestError(404,"Страница не найдена");
    }
    static string RevisionScope(string role,int id){
        if(role=="tech")return " AND kind='spec'";
        if(role=="client")return " AND (kind='quote' OR id=(SELECT revision FROM approved_specs WHERE order_id="+id+"))";
        return "";
    }
    const string DraftSelect=@"SELECT d.*,u.name AS author_name,
 EXISTS(SELECT 1 FROM draft_assets a WHERE a.draft=d.id AND a.kind='photo') AS has_photo,
 EXISTS(SELECT 1 FROM draft_assets a WHERE a.draft=d.id AND a.kind='model') AS has_model
 FROM product_drafts d JOIN users u ON u.id=d.author";
    object DraftApi(HttpListenerRequest request,string[] parts,Row user,string role) {
        Check(role=="tech" || role=="admin",403,"Доступ к черновикам закрыт");
        string scope=role=="tech"?" AND d.author="+Q(user["id"]):"";
        if(parts.Length==2 && request.HttpMethod=="GET")
            return db.Query(DraftSelect+" WHERE 1=1"+scope+" ORDER BY d.rowid DESC");
        if(parts.Length==2 && request.HttpMethod=="POST"){
            Check(role=="tech",403,"Создание черновика доступно технологу");
            var body=Body(request);
            string key=Token().Substring(0,16);
            SaveDraft(key,user,body,true);
            return new {id=key};
        }
        Check(parts.Length==3 || parts.Length==4,404,"Черновик не найден");
        string id=parts[2];
        var draft=db.One(DraftSelect+" WHERE d.id="+Q(id)+scope);
        Check(draft!=null,404,"Черновик не найден");
        if(parts.Length==3 && request.HttpMethod=="GET")return draft;
        Check(request.HttpMethod=="POST",404,"Действие не найдено");
        Check(S(draft,"product")=="",409,"Изделие уже опубликовано");
        var update=Body(request);
        Check(S(draft,"version")==S(update,"version"),409,"Черновик изменился. Откройте его снова");
        if(parts.Length==3){
            Check(role=="tech",403,"Параметры изделия редактирует технолог");
            SaveDraft(id,user,update,false);
        } else {
            Check(role=="admin" && parts[3]=="publish",403,"Публикация доступна администратору");
            int price=N(update,"price",1,10000000),stock=N(update,"stock",0,9999);
            string photo=S(draft,"has_photo")=="1"?"/api/draft-media/"+id+"/photo":"";
            db.Transaction(delegate {
                db.Query("INSERT INTO products(id,name,category,description,price,image) VALUES("+Q(id)+","+Q(draft["name"])+","+Q(draft["category"])+","+Q(draft["description"])+","+price+","+Q(photo)+")");
                db.Query("INSERT INTO variants VALUES("+Q(id+"-base")+","+Q(id)+","+Q(DesignLabel(S(draft,"design")))+","+Q(draft["color"])+","+Q(draft["finish"])+","+Q(draft["w"])+","+Q(draft["h"])+","+Q(draft["d"])+","+stock+")");
                db.Query("UPDATE product_drafts SET product="+Q(id)+",version=version+1 WHERE id="+Q(id));
            });
        }
        return true;
    }
    static string DesignLabel(string design) {
        switch(design) {
            case "curved-flutes": return "Вертикальная фрезеровка";
            case "nested-arches": return "Арочная фрезеровка";
            case "framed-panels": return "Рамочный фасад";
            default: return "Гладкий фасад";
        }
    }
    void SaveDraft(string id,Row user,Row body,bool create) {
        ValidateChoices(body,create?null:db.One("SELECT * FROM product_drafts WHERE id="+Q(id)),"name","category","description","color","finish");
        string design=Required(body,"design",30);
        Check(design=="plain" || design=="curved-flutes" || design=="nested-arches" || design=="framed-panels",400,"Выберите тип фасада");
        var values=new Row{
            {"name",Required(body,"name",100)},{"category",Required(body,"category",80)},{"description",Required(body,"description",600)},
            {"w",N(body,"w",300,6000)},{"h",N(body,"h",400,4000)},{"d",N(body,"d",250,1500)},
            {"doors",N(body,"doors",1,6)},{"sections",N(body,"sections",1,6)},{"design",design},
            {"layout",N(body,"layout",0,3)},{"color",Required(body,"color",80)},{"finish",Required(body,"finish",80)}
        };
        var columns=new List<string>();var input=new List<string>();var assignments=new List<string>();
        foreach(var entry in values){columns.Add(entry.Key);input.Add(Q(entry.Value));assignments.Add(entry.Key+"="+Q(entry.Value));}
        db.Transaction(delegate{
            if(create)db.Query("INSERT INTO product_drafts(id,author,"+String.Join(",",columns)+") VALUES("+Q(id)+","+Q(user["id"])+","+String.Join(",",input)+")");
            else db.Query("UPDATE product_drafts SET "+String.Join(",",assignments)+",version=version+1 WHERE id="+Q(id));
            SaveDraftAsset(id,"photo",body);
            SaveDraftAsset(id,"model",body);
        });
    }
    void SaveDraftAsset(string id,string kind,Row body) {
        string encoded=S(body,kind), mime=S(body,kind+"_mime");
        if(encoded=="")return;
        Check(encoded.Length<=(kind=="photo"?4000000:6000000),413,"Файл слишком большой");
        byte[] bytes;
        try{bytes=Convert.FromBase64String(encoded);}catch(FormatException){throw new RequestError(400,"Некорректный файл");}
        bool valid=bytes.Length>=16 && (kind=="photo"?
            (mime=="image/jpeg" && bytes[0]==255 && bytes[1]==216 && bytes[2]==255) ||
            (mime=="image/png" && bytes[0]==137 && bytes[1]==80 && bytes[2]==78 && bytes[3]==71 && bytes[4]==13 && bytes[5]==10 && bytes[6]==26 && bytes[7]==10):
            mime=="model/gltf-binary" && BitConverter.ToUInt32(bytes,0)==0x46546c67 && BitConverter.ToUInt32(bytes,4)==2 && BitConverter.ToUInt32(bytes,8)==bytes.Length);
        Check(valid,400,kind=="photo"?"Выберите фото JPEG или PNG":"Выберите модель GLB версии 2");
        db.Query("INSERT OR REPLACE INTO draft_assets VALUES("+Q(id)+","+Q(kind)+","+Q(mime)+","+Q(encoded)+")");
    }
    void AddVariant(string product,Row body) {
        ValidateChoices(body,null,"color","finish","face");
        string face=Q(Required(body,"face",80)),color=Q(Required(body,"color",80)),finish=Q(Required(body,"finish",80));
        int w=N(body,"w",100,6000),h=N(body,"h",100,4000),d=N(body,"d",100,3000);
        Check(db.One("SELECT id FROM variants WHERE product="+Q(product)+" AND face="+face+" AND color="+color+" AND finish="+finish+" AND w="+w+" AND h="+h+" AND d="+d)==null,409,"Такая комплектация уже есть");
        Check(db.One("SELECT id FROM products WHERE id="+Q(product))!=null,404,"Товар не найден");
        db.Query("INSERT INTO variants VALUES("+Q(Token().Substring(0,12))+","+Q(product)+","+face+","+color+","+finish+","+w+","+h+","+d+","+N(body,"stock",0,9999)+")");
    }
    static void Send(HttpListenerContext ctx,byte[] bytes,string type){
        ctx.Response.ContentType=type;
        ctx.Response.ContentLength64=bytes.Length;
        ctx.Response.OutputStream.Write(bytes,0,bytes.Length);
    }
    void Handle(HttpListenerContext ctx){
        try {
            ctx.Response.Headers["X-Content-Type-Options"]="nosniff";
            ctx.Response.Headers["Referrer-Policy"]="same-origin";
            ctx.Response.Headers["Content-Security-Policy"]="default-src 'self'; img-src 'self' data: https://upload.wikimedia.org; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
            string path=ctx.Request.Url.AbsolutePath;
            if(path.StartsWith("/api/")){
                ctx.Response.Headers["Cache-Control"]="no-store";
                var parts=path.Split(new[]{'/'},StringSplitOptions.RemoveEmptyEntries);
                lock(gate){
                    object answer=Api(ctx,parts);
                    if(ctx.Response.ContentType==null)Send(ctx,Encoding.UTF8.GetBytes(json.Serialize(answer)),"application/json; charset=utf-8");
                }
            } else {
                string mime="text/html; charset=utf-8",filename="index.html";
                if(path=="/app.js"){filename="app.js";mime="application/javascript; charset=utf-8";}
                else if(path=="/style.css"){filename="style.css";mime="text/css; charset=utf-8";}
                else if(path.StartsWith("/media/")){
                    string name=path.Substring(7);
                    Check(name.EndsWith(".jpg") && name.IndexOfAny(new[]{'/','\\','%'})<0,404,"Файл не найден");
                    filename=Path.Combine("media",name);mime="image/jpeg";
                }
                else Check(path=="/",404,"Страница не найдена");
                string local=Path.Combine(root,"public",filename);
                Check(File.Exists(local),404,"Файл не найден");
                if(mime=="image/jpeg")ctx.Response.Headers["Cache-Control"]="public, max-age=3600";
                Send(ctx,File.ReadAllBytes(local),mime);
            }
        } catch(RequestError error){
            ctx.Response.StatusCode=error.Status;
            Send(ctx,Encoding.UTF8.GetBytes(json.Serialize(new {error=error.Message})),"application/json; charset=utf-8");
        } catch(Exception error){
            Console.Error.WriteLine(error.Message);
            try{ctx.Response.StatusCode=500;Send(ctx,Encoding.UTF8.GetBytes("{\"error\":\"Ошибка сервера\"}"),"application/json; charset=utf-8");}catch(HttpListenerException){}
        } finally {ctx.Response.Close();}
    }
    public static void Run(string root,int port){
        var shop=new Shop(root);
        using(var listener=new HttpListener()){
            listener.Prefixes.Add("http://localhost:"+port+"/");
            listener.Start();
            Console.WriteLine("Local: http://localhost:"+port+"/");
            while(listener.IsListening){
                var context=listener.GetContext();
                ThreadPool.QueueUserWorkItem(delegate {shop.Handle(context);});
            }
        }
    }
}
}
