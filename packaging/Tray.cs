using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Threading;
using System.Text;
using System.Runtime.InteropServices;

class OrchardTray : ApplicationContext {
    readonly NotifyIcon icon = new NotifyIcon();
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    readonly ToolStripMenuItem title, state, codex, claude, warning, updates, problem, install, auto, open, prompts, pause;
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr hIcon);
    static Icon Mark(){
        using(var b=new Bitmap(48,48))
        using(var g=Graphics.FromImage(b)){
            g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.FillEllipse(Brushes.Orange,20,1,8,8);
            using(var green=new SolidBrush(Color.FromArgb(146,195,98))){
                g.FillPolygon(green,new Point[]{new Point(3,3),new Point(19,8),new Point(23,18),new Point(10,14)});
                g.FillPolygon(green,new Point[]{new Point(45,3),new Point(29,8),new Point(25,18),new Point(38,14)});
            }
            using(var purple=new SolidBrush(Color.FromArgb(198,150,249)))
                g.FillPolygon(purple,new Point[]{new Point(20,16),new Point(28,16),new Point(35,29),new Point(24,46),new Point(13,29)});
            g.FillEllipse(Brushes.Indigo,21,26,6,6);
            g.DrawLine(Pens.Indigo,24,30,24,46);
            var handle=b.GetHicon();
            try{return (Icon)Icon.FromHandle(handle).Clone();}finally{DestroyIcon(handle);}
        }
    }
    static void Send(string action){Console.WriteLine(action);Console.Out.Flush();}
    ToolStripMenuItem Item(string label,string action){
        var item=new ToolStripMenuItem(label);
        if(action==null)item.Enabled=false;
        else item.Click+=delegate{Send(action);};
        menu.Items.Add(item);
        return item;
    }
    OrchardTray(){
        title=Item("Script Orchard",null);
        state=Item("Starting...",null);
        codex=Item("ChatGPT",null);claude=Item("Claude",null);
        prompts=Item("",null);prompts.Available=false;
        warning=Item("",null);problem=Item("",null);
        menu.Items.Add(new ToolStripSeparator());
        open=Item("Open workspace","open");open.Enabled=false;
        Item("Refresh connections","refresh");
        pause=Item("Pause subscription prompts","pause");pause.Enabled=false;
        Item("Edit bridge settings","settings");
        Item("Restart bridge","restart");
        menu.Items.Add(new ToolStripSeparator());
        updates=Item("Checking for updates...",null);
        Item("Check for updates","check");
        install=Item("Update now","update");install.Enabled=false;
        auto=Item("Install updates automatically","auto");
        menu.Items.Add(new ToolStripSeparator());Item("Quit","quit");
        icon.Icon=Mark();icon.Text="Script Orchard Desktop Bridge";icon.ContextMenuStrip=menu;
        icon.DoubleClick+=delegate{if(open.Enabled)Send("open");};
        icon.Visible=true;
        var handle=menu.Handle;
        var t=new Thread(new ThreadStart(Listen));
        t.IsBackground=true;t.Start();
    }
    void Listen(){
        string line;
        while((line=Console.ReadLine())!=null){
            string[] parts=line.Split(new char[] { '\t' }, StringSplitOptions.None);
            if(parts.Length==12)menu.BeginInvoke((Action)(()=>Update(parts)));
        }
        menu.BeginInvoke((Action)(()=>ExitThread()));
    }
    void Update(string[] s){
        title.Text=s[0];state.Text=s[1];codex.Text=s[2];claude.Text=s[3];
        warning.Text=s[4];warning.Available=s[4].Length>0;
        problem.Text=s[9];problem.Available=s[9].Length>0;
        prompts.Text=s[10];prompts.Available=s[10].Length>0;
        pause.Text=s[11]=="yes"?"Resume subscription prompts":"Pause subscription prompts";pause.Enabled=s[10].Length>0;
        updates.Text=s[5];install.Enabled=s[6]=="yes";auto.Checked=s[7]=="yes";open.Enabled=s[8].Length>0;
        string tip=s[0]+"\n"+s[1];icon.Text=tip.Substring(0,Math.Min(63,tip.Length));
    }
    protected override void ExitThreadCore(){
        icon.Visible=false;icon.Icon.Dispose();icon.Dispose();menu.Dispose();base.ExitThreadCore();
    }
    [STAThread] static int Main(string[] args){
        Application.EnableVisualStyles();
        if(args.Length==1 && args[0]=="--tray"){
            Console.SetIn(new StreamReader(Console.OpenStandardInput(),new UTF8Encoding(false)));
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true});
            Application.Run(new OrchardTray());return 0;
        }
        string root=AppDomain.CurrentDomain.BaseDirectory;
        var start=new ProcessStartInfo(Path.Combine(root,"runtime","node.exe"),"app/packaging/entry.mjs");
        start.WorkingDirectory=root;start.CreateNoWindow=true;start.UseShellExecute=false;
        start.RedirectStandardError=true;
        try{
            using(var manager=Process.Start(start)){
                string error=manager.StandardError.ReadToEnd();
                manager.WaitForExit();
                if(manager.ExitCode!=0)MessageBox.Show(error.Contains("already running")?"Bridge is already running. Check the system tray.":"Cannot start the bridge. Check the extracted folder and write permissions.","Script Orchard");
                return manager.ExitCode;
            }
        }catch(Exception e){MessageBox.Show(e.Message,"Script Orchard");return 1;}
    }
}
