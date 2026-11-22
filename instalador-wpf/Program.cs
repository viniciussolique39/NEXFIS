using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Diagnostics;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace NexfisInstaller;

public sealed class Program : Application
{
    [STAThread] public static void Main() { new Program().Run(new InstallerWindow()); }
}
public sealed class InstallerWindow : Window
{
    const string Dest = @"C:\NEXFIS";
    readonly string Source = AppContext.BaseDirectory;
    readonly bool Remove = (Environment.ProcessPath ?? "").Contains("Desinstalar", StringComparison.OrdinalIgnoreCase);
    readonly string LogPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "NEXFIS", "instalador.log");
    readonly TextBlock status = new() { Text = "Pronto para iniciar.", FontSize = 16, Foreground = Brushes.White };
    readonly TextBlock detail = new() { Foreground = new SolidColorBrush(Color.FromRgb(167,180,197)), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0,10,0,0) };
    readonly ProgressBar progress = new() { Height = 10, Minimum = 0, Maximum = 100, Foreground = new SolidColorBrush(Color.FromRgb(255,136,0)), Background = new SolidColorBrush(Color.FromRgb(47,58,73)), Margin = new Thickness(0,24,0,0) };
    readonly Button start = new() { Height = 50, FontWeight = FontWeights.SemiBold };
    static readonly Brush Panel = new SolidColorBrush(Color.FromRgb(23,29,39));
    static readonly Brush Orange = new SolidColorBrush(Color.FromRgb(255,136,0));
    public InstallerWindow()
    {
        Title = Remove ? "NEXFIS — Desinstalador" : "NEXFIS — Instalador";
        Width = 760; Height = 540; MinWidth = 700; MinHeight = 490; WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = new SolidColorBrush(Color.FromRgb(12,16,23)); Foreground = Brushes.White; FontFamily = new FontFamily("Segoe UI");
        var outer = new Border { Background = Panel, BorderBrush = new SolidColorBrush(Color.FromRgb(48,60,76)), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(16), Margin = new Thickness(26), Padding = new Thickness(30) };
        Content = outer;
        var layout = new Grid();
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition());
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        outer.Child = layout;
        var head = new StackPanel();
        layout.Children.Add(head);
        var brand = new StackPanel { Orientation = Orientation.Horizontal };
        head.Children.Add(brand);
        brand.Children.Add(new Border { Background = Orange, Width = 54, Height = 54, CornerRadius = new CornerRadius(12), Child = new TextBlock { Text = "N", FontSize = 31, FontWeight = FontWeights.Bold, Foreground = Brushes.Black, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } });
        var names = new StackPanel { Margin = new Thickness(16,0,0,0), VerticalAlignment = VerticalAlignment.Center };
        brand.Children.Add(names);
        names.Children.Add(new TextBlock { Text = "NEXFIS", FontSize = 26, FontWeight = FontWeights.Bold });
        names.Children.Add(new TextBlock { Text = (Remove ? "DESINSTALADOR" : "INSTALADOR") + " WINDOWS  •  v1.0.18", FontSize = 11, Foreground = Brushes.LightGray });
        head.Children.Add(new Border { Background = new SolidColorBrush(Color.FromRgb(52,61,75)), Height = 1, Margin = new Thickness(0,24,0,24) });
        head.Children.Add(new TextBlock { Text = Remove ? "Remover serviço Windows" : "Instalar serviço Windows", FontSize = 25, FontWeight = FontWeights.Bold });
        head.Children.Add(new TextBlock { Text = Remove ? "Remove apenas o serviço. Os arquivos, o banco SQLite e o histórico permanecem." : "Instala o portal local e registra o serviço para iniciar com o Windows.", FontSize = 14, Foreground = Brushes.LightGray, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0,10,0,0) });
        var middle = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        Grid.SetRow(middle, 1); layout.Children.Add(middle);
        var box = new Border { Background = new SolidColorBrush(Color.FromRgb(35,44,58)), CornerRadius = new CornerRadius(10), Padding = new Thickness(20), Child = new StackPanel { Children = { status, detail } } };
        middle.Children.Add(box); middle.Children.Add(progress);
        middle.Children.Add(new TextBlock { Text = "Banco SQLite e histórico preservados.", Foreground = Brushes.LightGray, FontSize = 12, Margin = new Thickness(0,18,0,0) });
        var foot = new StackPanel(); Grid.SetRow(foot, 2); layout.Children.Add(foot);
        var actions = new Grid(); actions.ColumnDefinitions.Add(new ColumnDefinition()); actions.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(160) });
        foot.Children.Add(actions);
        start.Content = Remove ? "Remover serviço" : "Instalar NEXFIS"; start.Background = Orange; start.Foreground = Brushes.Black; start.BorderThickness = new Thickness(0); start.Margin = new Thickness(0,0,12,0); start.Click += Execute;
        actions.Children.Add(start);
        var close = new Button { Content = "Fechar", Background = new SolidColorBrush(Color.FromRgb(54,66,82)), Foreground = Brushes.White, BorderThickness = new Thickness(0), Height = 50 };
        close.Click += (_,_) => Close(); Grid.SetColumn(close,1); actions.Children.Add(close);
        foot.Children.Add(new TextBlock { Text = "Localhost:4100  •  Sem console  •  Diagnóstico em arquivo", Foreground = Brushes.LightGray, FontSize = 11, Margin = new Thickness(0,15,0,0) });
    }
    void Log(string message) { Directory.CreateDirectory(Path.GetDirectoryName(LogPath)!); File.AppendAllText(LogPath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {message}\n", Encoding.UTF8); }
    void Set(string message, int pct, string extra = "") { Dispatcher.Invoke(() => { status.Text = message; detail.Text = extra; progress.Value = pct; }); Log(message + " " + extra); }
    static async Task<(int Code,string Output)> Run(string cmd, string args, string dir)
    {
        var psi = new ProcessStartInfo(cmd,args) { WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("Falha ao iniciar " + cmd);
        var stdout = proc.StandardOutput.ReadToEndAsync(); var stderr = proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync(); return (proc.ExitCode, (await stdout) + "\n" + (await stderr));
    }
    static async Task<string?> Service()
    {
        foreach(var name in new[] {"nexfis.exe","nexfisexe.exe","NEXFIS"})
            if ((await Run("sc.exe",$"query \"{name}\"",Environment.SystemDirectory)).Code == 0) return name;
        return null;
    }
    static void Copy(string src, string dest)
    {
        Directory.CreateDirectory(dest);
        foreach(var file in Directory.EnumerateFiles(src))
        {
            var name=Path.GetFileName(file);
            if(name.EndsWith(".exe",StringComparison.OrdinalIgnoreCase) || name.Equals("NEXFIS.db",StringComparison.OrdinalIgnoreCase)) continue;
            File.Copy(file,Path.Combine(dest,name),false);
        }
        foreach(var dir in Directory.EnumerateDirectories(src))
        {
            var name=Path.GetFileName(dir);
            if(new[]{"node_modules","logs","data","instalador-wpf",".git"}.Contains(name,StringComparer.OrdinalIgnoreCase)) continue;
            Copy(dir,Path.Combine(dest,name));
        }
    }
    async void Execute(object sender,RoutedEventArgs e)
    {
        start.IsEnabled=false;
        try
        {
            if(Remove)
            {
                if(MessageBox.Show("Remover somente o serviço NEXFIS? Os dados serão preservados.","Confirmação",MessageBoxButton.YesNo,MessageBoxImage.Question)!=MessageBoxResult.Yes) return;
                Set("Localizando serviço...",15);
                var name=await Service();
                if(name is null) { Set("Serviço não encontrado. Nenhum dado foi alterado.",100); return; }
                Set("Parando serviço...",35);
                var stop=await Run("sc.exe",$"stop \"{name}\"",Environment.SystemDirectory); Log(stop.Output);
                for(int i=0;i<25;i++) { var r=await Run("sc.exe",$"query \"{name}\"",Environment.SystemDirectory); if(r.Output.Contains("STOPPED") || r.Code!=0) break; await Task.Delay(1000); }
                Set("Removendo serviço...",70);
                var deleted=await Run("sc.exe",$"delete \"{name}\"",Environment.SystemDirectory); Log(deleted.Output);
                if(deleted.Code!=0) throw new InvalidOperationException("Falha ao remover o serviço.");
                for(int i=0;i<12 && await Service()!=null;i++) await Task.Delay(1000);
                if(await Service()!=null) Set("Serviço marcado para remoção. Reinicie o Windows.",95);
                else Set("Serviço removido com sucesso! Dados preservados.",100);
                return;
            }
            Set("Verificando instalação...",10);
            if(File.Exists(Path.Combine(Dest,"sistema","server.js"))) throw new InvalidOperationException("Já existe instalação em C:\\NEXFIS. Nenhum arquivo foi substituído.");
            if(!File.Exists(Path.Combine(Source,"sistema","server.js"))) throw new FileNotFoundException("Coloque o EXE junto da pasta sistema do pacote NEXFIS.");
            if(await Service()!=null) throw new InvalidOperationException("Já existe um serviço NEXFIS registrado.");
            Set("Copiando arquivos...",25); await Task.Run(()=>Copy(Source,Dest));
            Set("Verificando Node.js...",40);
            var node=await Run("cmd.exe","/d /c node --version",Dest);
            var npm=await Run("cmd.exe","/d /c npm --version",Dest);
            if(node.Code!=0 || npm.Code!=0) throw new InvalidOperationException("Node.js e npm devem estar instalados e no PATH.");
            Set("Instalando dependências...",55);
            var deps=await Run("cmd.exe","/d /c npm install --omit=dev",Path.Combine(Dest,"sistema")); Log(deps.Output);
            if(deps.Code!=0) throw new InvalidOperationException("Falha ao instalar dependências.");
            Set("Registrando serviço...",70);
            var install=await Run("cmd.exe","/d /c node windows-service\\install.js",Path.Combine(Dest,"sistema")); Log(install.Output);
            string? service=null;
            for(int i=0;i<45 && service==null;i++) { service=await Service(); if(service==null) await Task.Delay(1000); }
            if(service==null) throw new InvalidOperationException("Serviço não registrado.");
            Log((await Run("sc.exe",$"config \"{service}\" start= auto",Dest)).Output);
            Set("Verificando servidor...",85);
            Log((await Run("sc.exe",$"start \"{service}\"",Dest)).Output);
            using var http=new HttpClient { Timeout=TimeSpan.FromSeconds(3) };
            bool healthy=false;
            for(int i=0;i<30 && !healthy;i++)
            {
                try { using var response=await http.GetAsync("http://127.0.0.1:4100/api/health"); healthy=response.IsSuccessStatusCode; }
                catch(HttpRequestException) {} catch(TaskCanceledException) {}
                if(!healthy) await Task.Delay(1000);
            }
            if(!healthy) throw new InvalidOperationException("Serviço registrado, mas não respondeu em localhost:4100.");
            Set("NEXFIS instalado e funcionando!",100,"http://localhost:4100");
        }
        catch(Exception ex) { Log(ex.ToString()); Set("Não foi possível concluir.",(int)progress.Value,ex.Message+"  Diagnóstico: "+LogPath); }
        finally { start.IsEnabled=true; }
    }
}
