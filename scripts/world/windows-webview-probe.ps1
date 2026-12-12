# Windows-only isolated capability probe. Run in desktop Windows PowerShell 5.1 (x64).
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SiteArchive,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ArchiveSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$WebSha,
    [Parameter(Mandatory)][string]$Output,
    [string]$Sdk = (Join-Path $HOME '.nuget/packages/microsoft.web.webview2/1.0.3719.77')
)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::UserInteractive -or -not [Environment]::Is64BitProcess -or
    [Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') { throw 'An interactive x64 STA desktop session is required.' }
$SiteArchive = (Resolve-Path -LiteralPath $SiteArchive).Path
if ((Get-FileHash -LiteralPath $SiteArchive -Algorithm SHA256).Hash -ine $ArchiveSha256) { throw 'Archive SHA-256 mismatch.' }
$override = @(Get-ChildItem Env: | Where-Object Name -in @('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS',
    'WEBVIEW2_BROWSER_EXECUTABLE_FOLDER', 'WEBVIEW2_USER_DATA_FOLDER', 'WEBVIEW2_RELEASE_CHANNEL_PREFERENCE'))
if ($override.Count) { throw 'Existing WebView2 environment overrides; use a clean process.' }
if (Test-Path -LiteralPath $Output) { throw 'Output must be a new directory.' }
$Output = [IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Path $Output | Out-Null
$work = Join-Path ([IO.Path]::GetTempPath()) ('studev-wv2-' + [Guid]::NewGuid().ToString('N'))
$site = Join-Path $work 'site'
New-Item -ItemType Directory -Path $site | Out-Null
$server = $null
try {
    & tar.exe -xzf $SiteArchive -C $site
    if ($LASTEXITCODE -ne 0) { throw 'Probe archive could not be extracted.' }
    if (-not (Test-Path -LiteralPath (Join-Path $site 'world/next/probe/index.html'))) { throw 'No probe page in archive.' }
    Get-ChildItem -LiteralPath $site -File -Recurse | Sort-Object FullName | ForEach-Object {
        [ordered]@{ path = $_.FullName.Substring($site.Length + 1).Replace('\','/'); bytes = $_.Length;
            sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Output 'site-files.json') -Encoding UTF8
    @'
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = process.argv[2], ready = process.argv[3];
const routes = new Map([['/world/next/probe/', path.join(root, 'world/next/probe/index.html')]]);
for (const name of fs.readdirSync(path.join(root, '_astro'))) {
  if (name.endsWith('.js')) routes.set('/_astro/' + name, path.join(root, '_astro', name));
}
const server = http.createServer((req, res) => {
  const file = req.method === 'GET' && routes.get(req.url.split('?')[0]);
  if (!file) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'Content-Type': file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'});
  fs.createReadStream(file).pipe(res);
});
server.listen(0, '127.0.0.1', () => fs.writeFileSync(ready, String(server.address().port)));
'@ | Set-Content -LiteralPath (Join-Path $work 'serve.cjs') -Encoding UTF8
    $ready = Join-Path $work 'port'
    $nodePath = (Get-Command node.exe -ErrorAction Stop).Source
    $server = Start-Process -FilePath $nodePath -ArgumentList ('"{0}" "{1}" "{2}"' -f (Join-Path $work 'serve.cjs'), $site, $ready) -PassThru -WindowStyle Hidden
    for ($i=0; $i -lt 100 -and -not (Test-Path -LiteralPath $ready); $i++) {
        if ($server.HasExited) { throw 'Loopback server exited.' }
        Start-Sleep -Milliseconds 100
    }
    $port = [int](Get-Content -LiteralPath $ready -Raw)
    $url = "http://127.0.0.1:$port/world/next/probe/"
    $coreDll = Join-Path $Sdk 'lib/net462/Microsoft.Web.WebView2.Core.dll'
    $winDll = Join-Path $Sdk 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'
    $oldPath = $env:PATH
    $env:PATH = (Join-Path $Sdk 'runtimes/win-x64/native') + ';' + $env:PATH
    try {
        [void][Reflection.Assembly]::LoadFrom($coreDll)
        [void][Reflection.Assembly]::LoadFrom($winDll)
        Add-Type -ReferencedAssemblies @('System.Windows.Forms.dll','System.Drawing.dll','System.Web.Extensions.dll',$coreDll,$winDll) -TypeDefinition @'
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

public static class WorldProbe {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    static async Task<string> Evaluate(CoreWebView2 core, string source) {
        string encoded = await core.ExecuteScriptAsync(source);
        return encoded == "null" ? null : new JavaScriptSerializer().Deserialize<string>(encoded);
    }
    static async Task Capture(Form form, WebView2 view, string page, string root, string output) {
        CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "profile"));
        await view.EnsureCoreWebView2Async(environment);
        CoreWebView2 core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsWebMessageEnabled = false;
        core.NewWindowRequested += (s,e) => e.Handled = true;
        core.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
        string[] modes = {"auto","webgpu","webgl2"};
        var js = new JavaScriptSerializer();
        File.WriteAllText(Path.Combine(output,"host.json"),js.Serialize(new {
            runtime = environment.BrowserVersionString, sdk = typeof(CoreWebView2).Assembly.GetName().Version.ToString(),
            os = Environment.OSVersion.Version.ToString(), clientWidth = form.ClientSize.Width, clientHeight = form.ClientSize.Height,
            monitorWidth = Screen.FromControl(form).Bounds.Width, monitorHeight = Screen.FromControl(form).Bounds.Height,
            origin = new Uri(page).GetLeftPart(UriPartial.Authority), processArchitecture = "x64", utc = DateTime.UtcNow.ToString("o")
        }));
        foreach (string mode in modes) {
            string allow = page + (mode == "auto" ? "" : "?backend=" + mode);
            EventHandler<CoreWebView2NavigationStartingEventArgs> navigating = (s,e) => {
                if (e.Uri != allow) e.Cancel = true;
            };
            var nav = new TaskCompletionSource<bool>();
            EventHandler<CoreWebView2NavigationCompletedEventArgs> navigated = (s,e) => {
                if (e.IsSuccess) nav.TrySetResult(true);
                else nav.TrySetException(new Exception("Navigation failed: " + e.WebErrorStatus));
            };
            core.NavigationStarting += navigating;
            core.NavigationCompleted += navigated;
            try {
                form.Text = "StuDev Windows WebView2 probe: " + mode;
                core.Navigate(allow);
                if (await Task.WhenAny(nav.Task,Task.Delay(15000)) != nav.Task) throw new TimeoutException("Navigation");
                await nav.Task;
                DateTime deadline = DateTime.UtcNow.AddSeconds(35);
                string receipt = null;
                while (DateTime.UtcNow < deadline) {
                    string candidate = await Evaluate(core, "document.querySelector('[data-pilot-output]')?.textContent || null");
                    if (!String.IsNullOrWhiteSpace(candidate)) {
                        var data = js.Deserialize<System.Collections.Generic.Dictionary<string,object>>(candidate);
                        var state = String.Concat(data["status"]);
                        if (String.Concat(data["requested"]) == mode && state != "initializing" && state != "sampling") {
                            receipt = candidate; break;
                        }
                    }
                    await Task.Delay(200);
                }
                if (receipt == null) throw new TimeoutException("No terminal probe receipt: " + mode);
                File.WriteAllText(Path.Combine(output,mode+".json"),receipt+"\n",new UTF8Encoding(false));
                using (var png = File.Create(Path.Combine(output,mode+".png")))
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,png);
                string context = await Evaluate(core, @"JSON.stringify({
                  secure: isSecureContext, visible: document.visibilityState,
                  focused: document.hasFocus(), dpr: devicePixelRatio,
                  gpuApi: !!navigator.gpu
                })");
                File.WriteAllText(Path.Combine(output,mode+"-context.json"),context+"\n",new UTF8Encoding(false));
            } finally {
                core.NavigationStarting -= navigating;
                core.NavigationCompleted -= navigated;
            }
        }
        string adapter = await Evaluate(core, @"(function(){
          const gl = document.createElement('canvas').getContext('webgl2');
          const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
          return JSON.stringify(ext ? {diagnosticContext: 'separate WebGL2 context',
            vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
            renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)} : null);
        })()");
        File.WriteAllText(Path.Combine(output,"adapter-hint.json"),adapter+"\n",new UTF8Encoding(false));
    }
    public static void Run(string page,string root,string output) {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Exception failure = null;
        using (var form = new Form { ClientSize = new Size(1280, 800), StartPosition = FormStartPosition.CenterScreen })
        using (var view = new WebView2 { Dock = DockStyle.Fill }) {
            form.Controls.Add(view);
            form.Shown += async (s,e) => {
                try { await Capture(form,view,page,root,output); }
                catch (Exception ex) { failure = ex; }
                finally { form.Close(); }
            };
            Application.Run(form);
        }
        if (failure != null) throw new Exception("WebView2 probe did not finish", failure);
    }
}
'@
        [WorldProbe]::Run($url, $work, $Output)
        [ordered]@{ web_commit = $WebSha; site_archive_sha256 = $ArchiveSha256; loopback = $true;
            note = 'Standalone WebView2 capability probe, not the StuDev production host or campus FPS.' } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Output 'provenance.json') -Encoding UTF8
    } finally { $env:PATH = $oldPath }
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
