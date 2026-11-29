# Run with Windows PowerShell: powershell -ExecutionPolicy Bypass -File tests/role-flows.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('mebelero-test-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $fixture
$probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$probe.Start()
$port = $probe.LocalEndpoint.Port
$probe.Stop()
$base = "http://localhost:$port/api"
$sessions = @{}
$server = $null
function CallApi($role, $path, $body) {
    $argsMap = @{Uri="$base/$path"; WebSession=$sessions[$role]; TimeoutSec=15}
    if ($null -ne $body) {
        $argsMap.Method = 'POST'
        $argsMap.ContentType = 'application/json; charset=utf-8'
        $argsMap.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 8 -Compress))
    }
    Invoke-RestMethod @argsMap
}
function Check($condition, $message) { if (!$condition) { throw $message } }
function ExpectStatus($status, [scriptblock]$work) {
    try { $null = & $work } catch {
        if ($_.Exception.Response.StatusCode.value__ -eq $status) { return }
        throw
    }
    throw "Expected HTTP $status"
}
function Step($role, $id, $action, $fields, $expected) {
    $fields.version = (CallApi $role "orders/$id").version
    $fields.action = $action
    $null = CallApi $role "orders/$id" $fields
    Check ((CallApi $role "orders/$id").status -eq $expected) "Wrong status after $action"
}
function Available($variant) {
    $products = CallApi guest products
    [int](($products.variants | Where-Object id -eq $variant).stock)
}
try {
    $stdout = Join-Path $fixture stdout.log
    $stderr = Join-Path $fixture stderr.log
    $oldData = $env:MEBELERO_DATA
    $oldDemo = $env:MEBELERO_DEMO
    try {
        $env:MEBELERO_DATA = $fixture
        $env:MEBELERO_DEMO = '1'
        if ($IsMacOS) {
            $server = Start-Process /bin/sh -ArgumentList @(('"{0}"' -f (Join-Path $root start-mac.sh)),$port) -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        } else {
            $server = Start-Process powershell.exe -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"{0}"' -f (Join-Path $root start.ps1)),'-Port',$port) -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
        }
    } finally { $env:MEBELERO_DATA=$oldData; $env:MEBELERO_DEMO=$oldDemo }
    $deadline = (Get-Date).AddMinutes(3)
    while (!(Select-String -LiteralPath $stdout -Pattern "Local: http://localhost:$port/" -Quiet)) {
        if ($server.HasExited -or (Get-Date) -gt $deadline) { throw "Server startup failed: $(Get-Content -LiteralPath $stderr -Raw)" }
        Start-Sleep -Milliseconds 200
    }
    foreach ($role in 'guest','client','manager','tech','admin','other') {
        $sessions[$role] = New-Object Microsoft.PowerShell.Commands.WebRequestSession
        if ($role -notin 'guest','other') {
            $null = CallApi $role login @{email="$role@mebelero.test";password='mebelero-demo'}
            Check ((CallApi $role me).role -eq $role) "Wrong login role: $role"
        }
    }
    $null = CallApi other register @{email='other@example.test';password='test-pass-123';name='Другой клиент'}
    ExpectStatus 401 { CallApi guest guide }
    ExpectStatus 403 { CallApi client guide }
    foreach ($role in 'admin','tech','manager') { Check ((CallApi $role guide).flows.Count -gt 0) 'Missing staff guide' }

    $callback = @{phone='+70000000001';email='visitor@example.test';comment='Нужен замер';token=[guid]::NewGuid().ToString()}
    $null = CallApi guest contact-requests $callback
    $null = CallApi guest contact-requests $callback
    $leads = @((CallApi manager orders) | Where-Object kind -eq contact)
    Check ($leads.Count -eq 1) 'Duplicate or missing contact request'
    Step manager $leads[0].id contacted @{} complete
    foreach ($role in 'guest','client') {
        $expected=if($role -eq 'guest'){401}else{403}
        ExpectStatus $expected { CallApi $role 'orders?view=search' }
        ExpectStatus $expected { CallApi $role 'order-filters' }
    }
    ExpectStatus 401 { CallApi guest help }
    ExpectStatus 403 { CallApi client help }
    foreach ($role in 'admin','tech','manager') {
        $guide=CallApi $role guide
        Check (!($guide.flows | Where-Object role -ne $role)) 'Unrelated transition in guide'
        Check (!!($guide.sections | Where-Object common)) 'Common chapters missing'
        Check (!!(CallApi $role order-filters)) 'Missing filter choices'
    }
    Check (!((CallApi tech guide).sections.title -contains 'Аналитика администратора')) 'Admin instructions exposed'
    $query='orders?view=search&kind=contact&status=complete'
    $leadId=[int]$leads[0].id
    Check (!!((CallApi manager $query)|Where-Object id -eq $leadId)) 'Filtered contact missing'
    Check (!((CallApi tech $query)|Where-Object id -eq $leadId)) 'Contact outside assignment exposed'
    Check (!!((CallApi admin 'orders?view=board')|Where-Object id -eq $leadId)) 'Recently closed contact missing'
    ExpectStatus 400 { CallApi admin 'orders?view=search&from=2026-01-02&to=2026-01-01' }
    if ($IsMacOS) {
        & /usr/bin/sqlite3 (Join-Path $fixture 'shop.sqlite') "UPDATE events SET created=datetime('now','-2 months') WHERE order_id=$leadId AND status='complete'"
        Check ($LASTEXITCODE -eq 0) 'Could not age the test fixture'
    } else {
    $job=Start-Job -ArgumentList $root,$fixture,$leadId -ScriptBlock {
        param($src,$dir,[int]$oid)
        Add-Type -Path @((Join-Path $src 'Shop.cs'),(Join-Path $src 'RevisionPdf.cs')) -ReferencedAssemblies 'System.Web.Extensions.dll','System.Drawing.dll'
        $type=[Mebelero.Shop].Assembly.GetType('Mebelero.Database')
        $db=$type.GetConstructor([type[]]@([string])).Invoke([object[]]@([string](Join-Path $dir 'shop.sqlite')))
        $null=$db.Query("UPDATE events SET created=datetime('now','-2 months') WHERE order_id=$oid AND status='complete'")
    }
    try { $null=Wait-Job $job; Receive-Job $job -ErrorAction Stop } finally { Remove-Job $job -Force }
    }
    Check (!((CallApi admin 'orders?view=board')|Where-Object id -eq $leadId)) 'Old closed order visible on board'
    Check (!!((CallApi manager $query)|Where-Object id -eq $leadId)) 'Archived contact missing from search'
    Write-Output 'PASS role-specific guides, order filters and closed-order retention'
    Write-Output 'PASS guest request and manager follow-up'

    $variant = ((CallApi guest products).variants | Where-Object { [int]$_.stock -gt 0 } | Select-Object -First 1).id
    $before = Available $variant
    $basket = @{kind='ready';contact='client@mebelero.test';items=@(@{variant=$variant;qty=1})}
    $id = (CallApi client orders $basket).id
    Check ((Available $variant) -eq $before) 'Stock changed before confirmation'
    Step manager $id confirm @{} confirmed
    Check ((Available $variant) -eq ($before-1)) 'Reservation missing'
    ExpectStatus 403 { Step client $id unreserve @{} new }
    Step manager $id unreserve @{} new
    Check ((Available $variant) -eq $before) 'Unreserve did not restore stock'
    Step manager $id confirm @{} confirmed
    Step manager $id cancel @{reason='По просьбе клиента'} cancelled
    Check ((Available $variant) -eq $before) 'Cancelled reservation not restored'
    $id = (CallApi client orders $basket).id
    foreach ($pair in @('confirm confirmed','ready ready','delivery delivery','paid delivery','complete complete')) {
        $parts = $pair.Split(' ')
        Step manager $id $parts[0] @{} $parts[1]
    }
    Check ((CallApi client "orders/$id").paid -eq '1') 'Payment not recorded'
    Write-Output 'PASS catalog checkout, reservation, cancellation, delivery and cash payment'

    $id = (CallApi client orders @{kind='custom';title='Шкаф';contact='client@mebelero.test'}).id
    ExpectStatus 404 { CallApi other "orders/$id" }
    ExpectStatus 403 { Step admin $id quote @{quote='Корпус|1|9000'} quoted }
    $initial = (CallApi manager "orders/$id").version
    Step manager $id quote @{quote="Корпус|1|9000`nФасады|2|1500"} quoted
    Check (!((CallApi manager 'orders?tasks=1')|Where-Object id -eq $id)) 'Quoted order remains in queue'
    ExpectStatus 409 { CallApi manager "orders/$id" @{action='quote';quote='Корпус|1|1';version=$initial} }
    Check ((CallApi client "orders/$id").amount -eq 12000) 'Wrong quote total'
    Step client $id approve @{} review
    Step client $id withdraw @{} quoted
    Step client $id approve @{} review
    foreach ($role in 'manager','tech'){
        Check (!!((CallApi $role 'orders?view=mine')|Where-Object id -eq $id)) 'Assignment missing'
    }
    foreach ($role in 'manager','tech','admin','client'){
        Check (!!((CallApi $role "orders/$id").workflow|Where-Object action -eq withdraw)) 'Workflow missing from detail'
    }
    ExpectStatus 403 { Step tech $id production @{} production }
    Step tech $id revision @{reason='Изменились размеры'} revision
    Check (!!((CallApi manager 'orders?tasks=1')|Where-Object id -eq $id)) 'Revision missing in queue'
    Step manager $id quote @{quote='Корпус|1|14000'} quoted
    Step client $id approve @{} review
    Step tech $id spec @{spec="Полка`t`t2"} review
    $issues=CallApi tech "orders/$id/spec-check" @{spec="Полка`t`t2`nПетля`t`t3"}
    Check ($issues.Count -eq 2 -and $issues[0].row -eq 0) 'Wrong required fields for shelf or hinge'
    ExpectStatus 400 { Step tech $id production @{} production }
    Step tech $id spec @{spec="Полка`t768 × 500 × 16`t2`tДуб"} review
    Check ((CallApi tech "orders/$id").spec_versions.Count -eq 2) 'Missing comparison snapshots'
    Step tech $id production @{} production
    Step tech $id ready @{} ready
    Step tech $id resume @{} production
    Step tech $id ready @{} ready
    Step admin $id delivery @{} delivery
    Step admin $id unship @{} ready
    Step manager $id complete @{} complete
    $detail = CallApi client "orders/$id"
    Check ($detail.revisions.Count -eq 3) 'Missing published snapshots'
    foreach ($revision in $detail.revisions) {
        $pdf=Invoke-WebRequest -UseBasicParsing -Uri "$base/orders/$id/pdf/$($revision.id)" -WebSession $sessions.client
        Check ([Text.Encoding]::ASCII.GetString($pdf.Content,0,5) -eq '%PDF-') 'Invalid PDF'
        if ($IsMacOS) {
            $pdfPath=Join-Path $fixture 'revision.pdf'
            [IO.File]::WriteAllBytes($pdfPath,$pdf.Content)
            $pdfText=& swift -e 'import PDFKit; print(PDFDocument(url:URL(fileURLWithPath:CommandLine.arguments[1]))?.string ?? "")' $pdfPath
            Check ($LASTEXITCODE -eq 0 -and ($pdfText -join ' ') -match 'Коммерческое предложение|Спецификация') 'Cyrillic missing in PDF'
        }
    }
    Write-Output 'PASS custom order, revision loop, access, stale edits, production and PDFs'

    $comment=@{body='@manager@mebelero.test проверьте';token='mention-test'}
    $null=CallApi tech "orders/$id/comments" $comment
    $null=CallApi tech "orders/$id/comments" $comment
    $null=CallApi tech "orders/$id/tags" @{action='add';label='Внутренняя метка'}
    $notice=CallApi manager notifications
    Check ($notice.Count -eq 1 -and $notice[0].order_id -eq $id) 'Notification count or target'
    $detail=CallApi client "orders/$id"
    Check (!$detail.comments -and !$detail.tags) 'Internal data visible'
    $null=CallApi manager "orders/$id/read-comments" @{through=$notice[0].id}
    Check ((CallApi manager notifications).Count -eq 0) 'Unread notice after acknowledgement'
    $analytics=CallApi admin admin/analytics
    Check ($analytics.techs[0].produced -eq 1) 'Technologist attribution'
    Check (($analytics.orders|Where-Object id -eq $id).producer_id -eq $analytics.techs[0].id) 'Production drilldown mismatch'
    ExpectStatus 403 { CallApi manager admin/analytics }
    $office=CallApi manager office
    Check ($office.logs[0].ip -and $office.logs[0].actor -like '*tech@*') 'Missing audit provenance'
    Write-Output 'PASS internal comments, tags, mention delivery, analytics and audit'

    $newColor='Тестовый орех'
    $choice=@{kind='color';value=$newColor}
    ExpectStatus 403 { CallApi client choice-requests $choice }
    $null=CallApi tech choice-requests $choice
    $pending=(CallApi admin admin/choices | ForEach-Object {$_}) | Where-Object value -eq $newColor
    Check (!!$pending) 'Choice request missing'
    $decision=@{id=$pending.id;status='approved'}
    ExpectStatus 403 { CallApi tech admin/choices $decision }
    $null=CallApi admin admin/choices $decision
    $options=CallApi guest choices
    Check (($options | Where-Object kind -eq color).value -contains $newColor) 'Approved color missing'
    $draft=@{name='Шкаф';category='Шкафы';description=($options|Where-Object kind -eq description|Select-Object -First 1).value;w=800;h=2000;d=550;doors=2;sections=2;layout=1;design='plain';color=$newColor;finish='Дуб'}
    $draftId=(CallApi tech drafts $draft).id
    $draftPath="drafts/$draftId"
    $publication=@{version=(CallApi admin $draftPath).version;price=27000;stock=2}
    ExpectStatus 403 { CallApi tech "$draftPath/publish" $publication }
    $null=CallApi admin "$draftPath/publish" $publication
    $published=(CallApi guest products)|Where-Object id -eq $draftId
    Check ($published.price -eq 27000 -and $published.variants[0].color -eq $newColor) 'Catalog publication failed'
    Write-Output 'PASS choice approval, draft creation and catalog publication'

    $profile=@{name='Новый покупатель';phone='+70000000002';address='Тестовая улица';email='updated@example.test';password='wrong'}
    ExpectStatus 403 { CallApi other profile $profile }
    $profile.password='test-pass-123'
    $null=CallApi other profile $profile
    $null=CallApi other logout @{}
    $null=CallApi other login @{email=$profile.email;password=$profile.password}
    $saved=CallApi other profile
    Check ($saved.profile.address -eq $profile.address -and $saved.history.Count -eq 4) 'Profile history mismatch'
    Write-Output 'PASS client profile changes, new login email and personal history'
} finally {
    if ($server -and !$server.HasExited) { $server.Kill(); $server.WaitForExit() }
    $tempRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
    $target=[IO.Path]::GetFullPath($fixture)
    if ([IO.Path]::GetDirectoryName($target) -eq $tempRoot -and [IO.Path]::GetFileName($target) -match '^mebelero-test-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $target -Recurse -Force
    }
}
