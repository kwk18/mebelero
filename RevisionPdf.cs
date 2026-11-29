using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
#if !NET
using System.Drawing;
using System.Drawing.Imaging;
#endif
using System.Globalization;

namespace Mebelero {
internal static class RevisionPdf {
    // Each page embeds a raster print sheet to preserve Cyrillic on any PDF viewer.
    internal static byte[] Create(int order,string title,string kind,int revision,string value,string amount,string date) {
        bool quote=kind=="quote";
        var lines=new List<string>();
        lines.Add((quote?"Коммерческое предложение":"Спецификация")+" · М-"+order.ToString("000"));
        lines.Add(title+" · версия "+revision+" · "+date);
        lines.Add("");
        foreach(string row in value.Replace("\r","").Split('\n')){
            if(quote){
                var cells=row.Split('|');
                int qty,price;
                if(cells.Length==3 && int.TryParse(cells[1],out qty) && int.TryParse(cells[2],out price)){
                    lines.Add(cells[0]+"   "+qty+" шт. × "+price+" ₽ = "+((long)qty*price)+" ₽");continue;
                }
            } else if(row.Contains("\t")){
                string[] names={"Деталь","Размеры, мм","Количество","Материал / отделка","Комментарий"};
                string[] cells=row.Split('\t');
                for(int i=0;i<Math.Min(names.Length,cells.Length);i++)if(cells[i].Length>0)lines.Add(names[i]+": "+cells[i]);
                lines.Add("");continue;
            }
            lines.Add(row);
        }
        if(quote)lines.Add("Итого: "+amount+" ₽");
#if NET
        return PortablePdf.Render(lines);
#else
        var images=new List<byte[]>();
        using(var page=new Bitmap(1000,1414))
        using(var g=Graphics.FromImage(page))
        using(var font=new Font("Arial",21,GraphicsUnit.Pixel)){
            g.Clear(Color.White);int y=60;
            Action finish=delegate {using(var jpg=new MemoryStream()){page.Save(jpg,ImageFormat.Jpeg);images.Add(jpg.ToArray());}g.Clear(Color.White);y=60;};
            foreach(string line in lines){
                int pos=0;
                do{
                    if(y>1320)finish();
                    int len=Math.Min(80,line.Length-pos);
                    while(len>1 && g.MeasureString(line.Substring(pos,len),font).Width>875)len--;
                    g.DrawString(line.Substring(pos,len),font,Brushes.Black,60,y);
                    pos+=len;y+=32;
                }while(pos<line.Length);
            }
            finish();
        }
        using(var output=new MemoryStream()){
            Action<string> write=delegate(string s){byte[] bytes=Encoding.ASCII.GetBytes(s);output.Write(bytes,0,bytes.Length);};
            var offsets=new List<long>{0};
            Action<int> obj=delegate(int n){offsets.Add(output.Position);write(n+" 0 obj\n");};
            write("%PDF-1.4\n");obj(1);write("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
            obj(2);write("<< /Type /Pages /Count "+images.Count+" /Kids [");
            for(int i=0;i<images.Count;i++)write((3+3*i)+" 0 R ");
            write("] >>\nendobj\n");
            for(int i=0;i<images.Count;i++){
                int n=3+3*i;obj(n);write("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im "+(n+1)+" 0 R >> >> /Contents "+(n+2)+" 0 R >>\nendobj\n");
                obj(n+1);write("<< /Type /XObject /Subtype /Image /Width 1000 /Height 1414 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+images[i].Length+" >>\nstream\n");
                output.Write(images[i],0,images[i].Length);write("\nendstream\nendobj\n");
                string draw="q 595 0 0 842 0 0 cm /Im Do Q\n";obj(n+2);write("<< /Length "+draw.Length+" >>\nstream\n"+draw+"endstream\nendobj\n");
            }
            long xref=output.Position;write("xref\n0 "+offsets.Count+"\n0000000000 65535 f \n");
            for(int i=1;i<offsets.Count;i++)write(offsets[i].ToString("D10",CultureInfo.InvariantCulture)+" 00000 n \n");
            write("trailer\n<< /Size "+offsets.Count+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF");return output.ToArray();
        }
#endif
    }
}
}
