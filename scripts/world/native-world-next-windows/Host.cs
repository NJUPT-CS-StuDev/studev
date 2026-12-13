using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

public static class SceneHost {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
    static readonly UTF8Encoding utf8 = new UTF8Encoding(false);
    static async Task<string> Evaluate(CoreWebView2 core,string code) {
        var r = await core.ExecuteScriptAsync(code);
        return r == "null" ? null : new JavaScriptSerializer { MaxJsonLength=8000000 }.Deserialize<string>(r);
    }
    static async Task SavePreview(CoreWebView2 core,string file) {
        using(var stream=File.Create(file))
            await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg,stream);
    }
    static async Task RunOne(Form form, WebView2 view, string page, string work, string output,
                              string observer,string backend,string spawn,string viewport,bool cold) {
        var id = spawn + "-" + backend;
        var prefix = Path.Combine(output,id);
        form.Text = "StuDev WebView2: " + id;
        var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(work,id+"-profile"));
        await view.EnsureCoreWebView2Async(env);
        var core=view.CoreWebView2;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.AreDefaultContextMenusEnabled=false;
        core.Settings.IsWebMessageEnabled=false;
        core.PermissionRequested += (s,e) => e.State=CoreWebView2PermissionState.Deny;
        core.NewWindowRequested += (s,e) => e.Handled=true;
        var url=page+"?backend="+backend+"&camera="+spawn;
        if(viewport!="legacy")url+="&measure-viewport="+viewport;
        core.NavigationStarting += (s,e) => { if(e.Uri!=url)e.Cancel=true; };
        core.AddWebResourceRequestedFilter("https://*",CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (s,e) => {
            if(e.Request.Uri.StartsWith("https://",StringComparison.OrdinalIgnoreCase))
              e.Response=env.CreateWebResourceResponse(null,403,"Local only","");
        };
        await core.AddScriptToExecuteOnDocumentCreatedAsync(observer);
        var events=core.GetDevToolsProtocolEventReceiver("Tracing.dataCollected");
        var complete=core.GetDevToolsProtocolEventReceiver("Tracing.tracingComplete");
        var done=new TaskCompletionSource<string>();
        var data=new StringBuilder();
        events.DevToolsProtocolEventReceived+=(s,e)=>data.AppendLine(e.ParameterObjectAsJson);
        complete.DevToolsProtocolEventReceived+=(s,e)=>done.TrySetResult(e.ParameterObjectAsJson);
        var nav = new TaskCompletionSource<bool>();
        core.NavigationCompleted += (s,e) => {
            if(e.IsSuccess)nav.TrySetResult(true);
            else nav.TrySetException(new Exception("Navigation failed: "+e.WebErrorStatus));
        };
        view.Focus();
        await core.CallDevToolsProtocolMethodAsync("Tracing.start",
            "{\"traceConfig\":{\"includedCategories\":[\"benchmark\",\"blink.user_timing\"],\"excludedCategories\":[\"*\"],\"traceBufferSizeInKb\":131072},\"transferMode\":\"ReportEvents\"}");
        Console.WriteLine("Start "+id+" "+DateTime.UtcNow.ToString("o"));
        var then=DateTime.UtcNow;var timer=Stopwatch.StartNew();
        core.Navigate(url);
        if(await Task.WhenAny(nav.Task,Task.Delay(30000))!=nav.Task)throw new TimeoutException(id+" navigation");
        await nav.Task;
        double firstSeen=0, screenshot=0;
        string receipt=null;
        while(timer.Elapsed.TotalSeconds<80) {
            var state=await core.ExecuteScriptAsync("window.__worldReceipt ? 2 : window.__worldFirst ? 1 : 0");
            if(state=="1" && firstSeen==0) {
                firstSeen=timer.Elapsed.TotalMilliseconds;
                // CapturePreview perturbs the compositor. Only the legacy single-run path
                // takes a screenshot; matrix timing runs have no frame capture in-band.
                if(cold) form.Text = "StuDev " + id + ": hold W until movement, then release";
                if(viewport=="legacy" && !cold){
                    await Task.Delay(900);
                    await SavePreview(core,prefix+".jpg");
                    screenshot=timer.Elapsed.TotalMilliseconds;
                }
            }
            if(state=="2") {
                receipt=await Evaluate(core,"JSON.stringify(window.__worldReceipt)");
                break;
            }
            await Task.Delay(firstSeen>0?400:40);
        }
        await Task.Delay(250);
        await core.CallDevToolsProtocolMethodAsync("Tracing.end","{}");
        if(await Task.WhenAny(done.Task,Task.Delay(30000))!=done.Task)throw new TimeoutException(id+" trace");
        var js=new JavaScriptSerializer();
        var meta=new {
            runtime=env.BrowserVersionString, sdk=typeof(CoreWebView2).Assembly.GetName().Version.ToString(),
            utc=then.ToString("o"),os=Environment.OSVersion.Version.ToString(), screen=Screen.FromControl(form).Bounds.Size.ToString(),
            clientPixels=new int[]{view.Width,view.Height},dpi=GetDpiForWindow(form.Handle),
            ac=SystemInformation.PowerStatus.PowerLineStatus.ToString(),
            navToFirstMarkerPollMs=firstSeen,navToCapturedSceneMs=screenshot,
            trace=js.DeserializeObject(await done.Task),urlPath=new Uri(url).PathAndQuery
        };
        File.WriteAllText(prefix+"-host.json",js.Serialize(meta)+"\n",utf8);
        File.WriteAllText(Path.Combine(work,id+".trace"),data.ToString(),utf8);
        if(receipt==null)throw new TimeoutException(id+" no receipt");
        File.WriteAllText(prefix+".json",receipt+"\n",utf8);
        if(firstSeen==0 && !cold)await SavePreview(core,prefix+"-error.jpg");
        if(receipt.Contains("\"success\":false"))Console.WriteLine("INVALID "+id);
        Console.WriteLine("Captured "+id+" "+DateTime.UtcNow.ToString("o"));
    }
    static async Task All(Form form,string page,string work,string output,string observer,string cases,string viewport,int width,int height,bool cold) {
        foreach(string entry in cases.Split(',')) {
            var fields=entry.Split('-');
            using(var view=new WebView2{Dock=DockStyle.Fill}){
                form.Controls.Add(view);
                if(viewport!="legacy" && (!Screen.FromControl(form).WorkingArea.Contains(form.Bounds)
                    || view.Width!=width || view.Height!=height))
                    throw new InvalidOperationException("Requested client cannot fit the current display; choose smaller dimensions.");
                await RunOne(form,view,page,work,output,observer,fields[1],fields[0],viewport,cold);
                form.Controls.Remove(view);
            }
            await Task.Delay(450);
        }
    }
    public static void Run(string page,string work,string output,string observer,string cases,string viewport,int width,int height,bool cold) {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Exception failure=null;
        using(var form=new Form { ClientSize=new Size(width,height),StartPosition=FormStartPosition.CenterScreen,
                  FormBorderStyle=FormBorderStyle.FixedSingle,MaximizeBox=false }) {
            form.Shown+=async(s,e)=>{
                try {await All(form,page,work,output,observer,cases,viewport,width,height,cold);}
                catch(Exception ex) {failure=ex;}
                finally {form.Close();}
            };
            Application.Run(form);
        }
        if(failure!=null)throw new Exception("Capture failure",failure);
    }
}
