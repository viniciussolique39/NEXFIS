using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace NexfisInstaller;

public sealed class Program : Application
{
    [STAThread]
    public static void Main()
    {
        using var instance = new Mutex(true, @"Global\NEXFIS-Setup-1.0.21", out var first);
        if (!first)
        {
            MessageBox.Show("Já existe uma janela de instalação ou desinstalação aberta.", "NEXFIS");
            return;
        }

        try { new Program().Run(new InstallerWindow()); }
        finally { instance.ReleaseMutex(); }
    }
}
public sealed class InstallerWindow : Window
{
    const string Dest = @"C:\NEXFIS";
    readonly string Source = AppContext.BaseDirectory;
    #if NEXFIS_UNINSTALLER
    static readonly bool Remove = true;
#else
    static readonly bool Remove = false;
#endif
    readonly string LogPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "NEXFIS", "instalador.log");
    readonly TextBlock status = new() { Text = "Pronto para iniciar.", FontSize = 16, Foreground = Brushes.White };
    readonly TextBlock detail = new() { Foreground = new SolidColorBrush(Color.FromRgb(167,180,197)), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0,10,0,0) };
    readonly ProgressBar progress = new() { Height = 10, Minimum = 0, Maximum = 100, Foreground = new SolidColorBrush(Color.FromRgb(255,136,0)), Background = new SolidColorBrush(Color.FromRgb(47,58,73)), Margin = new Thickness(0,24,0,0) };
    readonly Button start = new() { Height = 50, FontWeight = FontWeights.SemiBold };
    static readonly Brush Panel = new SolidColorBrush(Color.FromRgb(23,29,39));
    static readonly Brush Orange = new SolidColorBrush(Color.FromRgb(255,136,0));
    readonly Grid stageHost = new();
    readonly TextBlock headerTitle = new();
    readonly StackPanel steps = new();
    readonly TextBlock percentLabel = new();
    readonly StackPanel actionsHost = new();
    readonly ScrollViewer contentScroll;
    int stage = 0;
    bool lightMode = false;
    Border? windowFrame;
    Grid? titleBar;
    TextBlock? versionLabel;
    Button? themeToggle;
    static Brush B(byte r, byte g, byte b) => new SolidColorBrush(Color.FromRgb(r,g,b));
    Brush Surface => lightMode ? B(247,249,252) : B(11,15,21);
    Brush SurfaceAlt => lightMode ? B(234,239,246) : B(20,25,33);
    Brush Ink => lightMode ? B(29,38,51) : Brushes.White;
    Brush SecondaryInk => lightMode ? B(84,97,113) : Muted;
    static ControlTemplate RoundedButtonTemplate()
    {
        var border = new FrameworkElementFactory(typeof(Border));
        border.SetValue(Border.BackgroundProperty, new System.Windows.TemplateBindingExtension(Control.BackgroundProperty));
        border.SetValue(Border.BorderBrushProperty, new System.Windows.TemplateBindingExtension(Control.BorderBrushProperty));
        border.SetValue(Border.BorderThicknessProperty, new System.Windows.TemplateBindingExtension(Control.BorderThicknessProperty));
        border.SetValue(Border.CornerRadiusProperty, new CornerRadius(10));
        var content = new FrameworkElementFactory(typeof(ContentPresenter));
        content.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
        content.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
        border.AppendChild(content);
        return new ControlTemplate(typeof(Button)) { VisualTree = border };
    }
    void StyleButton(Button button)
    {
        button.Template = RoundedButtonTemplate();
        button.BorderThickness = new Thickness(0);
        button.Cursor = System.Windows.Input.Cursors.Hand;
        button.Padding = new Thickness(12,6,12,6);
    }
    void ApplyTheme()
    {
        Background = Surface;
        if(windowFrame != null) { windowFrame.Background = Surface; windowFrame.BorderBrush = lightMode ? B(184,194,207) : B(73,83,97); }
        if(titleBar != null) titleBar.Background = SurfaceAlt;
        if(themeToggle != null) { themeToggle.Content = lightMode ? "☾" : "☀"; themeToggle.Foreground = Ink; }
        if(versionLabel != null) { versionLabel.Foreground = SecondaryInk; ((StackPanel)versionLabel.Parent).Background = Surface; }
        void Walk(DependencyObject parent)
        {
            for(int i=0;i<System.Windows.Media.VisualTreeHelper.GetChildrenCount(parent);i++)
            {
                var child = System.Windows.Media.VisualTreeHelper.GetChild(parent,i);
                if(child is TextBlock t)
                {
                    if(t.Foreground is SolidColorBrush fb)
                    {
                        var c = fb.Color;
                        if(c == Colors.White || c == Color.FromRgb(190,198,207) || c == Color.FromRgb(167,180,197) || c == Color.FromRgb(172,186,201))
                            t.Foreground = c == Colors.White ? Ink : SecondaryInk;
                        else if(c == Color.FromRgb(29,38,51) || c == Color.FromRgb(84,97,113))
                            t.Foreground = c == Color.FromRgb(29,38,51) ? Ink : SecondaryInk;
                    }
                }
                if(child is Border bd && bd != windowFrame)
                {
                    if(bd.Background is SolidColorBrush bb)
                    {
                        if(bb.Color == Color.FromRgb(20,25,32) || bb.Color == Color.FromRgb(234,239,246)) bd.Background = SurfaceAlt;
                    }
                }
                if(child is Button btn && btn != themeToggle)
                {
                    if(btn.Background is SolidColorBrush cb)
                    {
                        if(cb.Color == Color.FromRgb(39,46,54) || cb.Color == Color.FromRgb(43,52,65) || cb.Color == Color.FromRgb(220,226,234))
                        { btn.Background = lightMode ? B(220,226,234) : B(43,52,65); btn.Foreground = Ink; }
                    }
                }
                Walk(child);
            }
        }
        if(Content is DependencyObject root) Walk(root);
        if(currentLogViewer != null) {
            currentLogViewer.Background = lightMode ? B(231,236,244) : B(15,20,28);
            currentLogViewer.Foreground = SecondaryInk;
        }
    }
    void ToggleTheme() { lightMode = !lightMode; ApplyTheme(); }
    readonly StringBuilder sessionLog = new();
    TextBlock? currentLogViewer;
    Expander MakeLogExpander()
    {
        currentLogViewer = new TextBlock {
            Text = sessionLog.ToString(), TextWrapping = TextWrapping.Wrap,
            FontFamily = new FontFamily("Consolas"), FontSize = 11, Padding = new Thickness(8)
        };
        var expander = new Expander {
            Header = "Ver detalhes", IsExpanded = false,
            Foreground = Muted, Background = Brushes.Transparent,
            Margin = new Thickness(0,15,0,0), Content = currentLogViewer
        };
        expander.Expanded += (_,_) => { expander.Header = "Ocultar detalhes"; };
        expander.Collapsed += (_,_) => { expander.Header = "Ver detalhes"; };
        return expander;
    }
    readonly string[] installSteps = { "Verificando pré-requisitos", "Copiando arquivos do sistema", "Verificando dependências locais", "Registrando o serviço do Windows", "Iniciando o serviço" };
    readonly string[] removeSteps = { "Localizando o serviço do NEXFIS", "Parando o serviço do NEXFIS", "Removendo o registro do serviço", "Verificando a remoção" };
    static readonly Brush Muted = new SolidColorBrush(Color.FromRgb(190,198,207));
    static readonly Brush Green = new SolidColorBrush(Color.FromRgb(28,188,83));
    public InstallerWindow()
    {
        Title = Remove ? "NEXFIS — Desinstalador" : "NEXFIS — Instalador";
        Width = 700; Height = Math.Min(690, SystemParameters.WorkArea.Height); MinWidth = 400; MinHeight = 340;
        MaxWidth = 980; MaxHeight = 850; ResizeMode = ResizeMode.CanResize;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        WindowStyle = WindowStyle.None;
        Background = new SolidColorBrush(Color.FromRgb(9,12,17));
        Foreground = Brushes.White; FontFamily = new FontFamily("Segoe UI");
        var frame = new Border { BorderBrush = new SolidColorBrush(Color.FromRgb(73,83,97)), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(12), Background = new SolidColorBrush(Color.FromRgb(11,15,21)) };
        Content = frame; windowFrame = frame;
        var root = new Grid { ClipToBounds = true }; frame.Child = root;
        var waves = new System.Windows.Shapes.Ellipse {
            Width = 580, Height = 210, HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0,0,-235,-117),
            Fill = new LinearGradientBrush(Color.FromRgb(255,103,0),Color.FromRgb(122,44,0),45)
        };
        root.Children.Add(waves);
        var wave2 = new System.Windows.Shapes.Ellipse {
            Width = 600, Height = 160, HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0,0,-220,-108),
            Stroke = new SolidColorBrush(Color.FromRgb(255,145,24)), StrokeThickness = 12,
            Fill = Brushes.Transparent
        };
        root.Children.Add(wave2);
        var main = new Grid { Margin = new Thickness(0) }; root.Children.Add(main);
        main.RowDefinitions.Add(new RowDefinition { Height = new GridLength(43) });
        main.RowDefinitions.Add(new RowDefinition());
        main.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var top = new Grid { Background = new SolidColorBrush(Color.FromRgb(20,25,33)) };
        top.ColumnDefinitions.Add(new ColumnDefinition()); top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(46) }); top.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(46) });
        main.Children.Add(top); titleBar = top;
        top.MouseLeftButtonDown += (_, e) => {
            if(e.ChangedButton == System.Windows.Input.MouseButton.Left && e.ClickCount == 1)
                DragMove();
        };
        var brand = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12,0,0,0) };
        top.Children.Add(brand);
        brand.Children.Add(new Border { Width = 23, Height = 23, Background = Orange, CornerRadius = new CornerRadius(5), Child = new TextBlock { Text = "N", Foreground = Brushes.Black, FontSize = 16, FontWeight = FontWeights.Black, TextAlignment = TextAlignment.Center } });
        brand.Children.Add(new TextBlock { Text = Remove ? "  NEXFIS — Desinstalador" : "  NEXFIS — Instalador", FontSize = 14, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
        var x = new Button { Content = "×", FontSize = 23, Foreground = Brushes.White, Background = Brushes.Transparent, BorderThickness = new Thickness(0), Cursor = System.Windows.Input.Cursors.Hand };
        x.Click += (_,_) => { if(stage != 1) Close(); else MessageBox.Show("Aguarde a operação terminar para fechar.", "NEXFIS"); };
        Grid.SetColumn(x,2); top.Children.Add(x);
        themeToggle = new Button { Content = "☀", FontSize = 20, Foreground = Brushes.White, Background = Brushes.Transparent, BorderThickness = new Thickness(0), ToolTip = "Alternar tema claro/escuro" };
        themeToggle.Click += (_,_) => ToggleTheme();
        Grid.SetColumn(themeToggle,1); top.Children.Add(themeToggle);
        contentScroll = new ScrollViewer {
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Background = Brushes.Transparent,
            Content = stageHost
        };
        Grid.SetRow(contentScroll,1); main.Children.Add(contentScroll);
        var footer = new TextBlock { Text = "v1.0.21", Margin = new Thickness(16,0,0,9), FontSize = 12, Foreground = Muted, VerticalAlignment = VerticalAlignment.Bottom };
        var bottom = new StackPanel { Background = Surface };
        actionsHost.Margin = new Thickness(24,8,24,0);
        bottom.Children.Add(actionsHost);
        bottom.Children.Add(footer);
        Grid.SetRow(bottom,2); main.Children.Add(bottom); versionLabel = footer;
        Closing += (_, e) => { if (stage == 1) e.Cancel = true; };
        RenderWelcome();
        ApplyTheme();
    }
    TextBlock Text(string value, int fontSize, bool bold = false, Brush? color = null) => new()
    {
        Text = value, FontSize = fontSize, FontWeight = bold ? FontWeights.Bold : FontWeights.Normal,
        Foreground = color ?? Brushes.White, TextWrapping = TextWrapping.Wrap,
        HorizontalAlignment = HorizontalAlignment.Center, TextAlignment = TextAlignment.Center
    };
    static string IconLabel(string icon, string text) => icon + "   " + text;
    Border IconTile(string glyph, Brush fill, Brush foreground, int size=58) => new() {
        Width=size, Height=size, CornerRadius=new CornerRadius(12), Background=fill,
        Child=new TextBlock { Text=glyph, FontSize=size*0.70, FontWeight=FontWeights.Black,
            Foreground=foreground, HorizontalAlignment=HorizontalAlignment.Center,
            VerticalAlignment=VerticalAlignment.Center }
    };
    DockPanel InfoLine(string glyph, string label, Brush? fg=null)
    {
        var row=new DockPanel { Margin=new Thickness(0,0,0,8) };
        row.Children.Add(new TextBlock { Text=glyph, FontSize=17, Width=30,
            Foreground=fg ?? (lightMode ? B(70,82,99) : Brushes.White) });
        row.Children.Add(new TextBlock { Text=label, FontSize=14.5, TextWrapping=TextWrapping.Wrap,
            Foreground=fg ?? Ink, VerticalAlignment=VerticalAlignment.Center });
        return row;
    }
    Button ActionButton(string label, Brush bg, Brush fg)
    {
        var button = new Button { Content = label, Height = 51, FontSize = 17, FontWeight = FontWeights.SemiBold,
            Foreground = fg, Background = bg, BorderThickness = new Thickness(0),
            Cursor = System.Windows.Input.Cursors.Hand };
        StyleButton(button);
        return button;
    }
    StackPanel Body() => new() { HorizontalAlignment = HorizontalAlignment.Stretch, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(48,20,48,24) };
    void RenderWelcome()
    {
        stage = 0; stageHost.Children.Clear(); actionsHost.Children.Clear(); contentScroll.ScrollToTop();
        var body = Body(); stageHost.Children.Add(body);
        var logo = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
        logo.Children.Add(IconTile("N",Orange,Brushes.Black));
        logo.Children.Add(new TextBlock { Text = " NEXFIS", FontSize = 35, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center });
        body.Children.Add(logo);
        var title = Text(Remove ? "Remoção do serviço NEXFIS" : "Instalador do sistema NEXFIS", 22, true);
        title.Margin = new Thickness(0,22,0,13); body.Children.Add(title);
        var description = Text(Remove
            ? "Remove o serviço do Windows sem apagar os arquivos do sistema, o banco de dados ou o histórico de validações."
            : "Instala o NEXFIS como serviço do Windows, configura a inicialização automática e mantém o servidor local (porta 4100).", 16, false, Muted);
        description.LineHeight = 25; body.Children.Add(description);
        start.Content = Remove ? IconLabel("▤", "Desinstalar NEXFIS") : IconLabel("⬡", "Instalar NEXFIS");
        start.Height = 53; start.FontSize = 17; start.FontWeight = FontWeights.Bold;
        start.Background = Remove ? new SolidColorBrush(Color.FromRgb(190,35,43)) : Orange;
        start.Foreground = Brushes.White; start.BorderThickness = new Thickness(0);
        start.Margin = new Thickness(0,0,0,6);
        start.Click -= Execute; start.Click += Execute;
        StyleButton(start);
        actionsHost.Children.Add(start);
        var close = ActionButton("Cancelar",new SolidColorBrush(Color.FromRgb(39,46,54)),Brushes.White);
        close.Margin = new Thickness(0,0,0,6); close.Click += (_,_) => Close(); actionsHost.Children.Add(close);
        ApplyTheme();
    }
    void RenderProgress()
    {
        stage = 1; stageHost.Children.Clear(); actionsHost.Children.Clear(); contentScroll.ScrollToTop();
        var body = Body(); body.VerticalAlignment = VerticalAlignment.Top; body.Margin = new Thickness(48,28,48,28);
        stageHost.Children.Add(body);
        headerTitle.Text = Remove ? "Removendo o NEXFIS" : "Instalando o NEXFIS";
        headerTitle.FontSize = 23; headerTitle.FontWeight = FontWeights.Bold; headerTitle.Foreground = Brushes.White;
        body.Children.Add(headerTitle);
        var sub = Text("Aguarde, o processo pode levar alguns instantes.",15,false,Muted);
        sub.HorizontalAlignment = HorizontalAlignment.Left; sub.TextAlignment = TextAlignment.Left;
        sub.Margin = new Thickness(0,8,0,22); body.Children.Add(sub);
        steps.Children.Clear(); body.Children.Add(steps);
        var progressLine = new Grid { Margin = new Thickness(0,29,0,0) };
        progressLine.ColumnDefinitions.Add(new ColumnDefinition()); progressLine.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(55) });
        body.Children.Add(progressLine);
        progress.Height = 13; progress.Margin = new Thickness(0,0,0,0);
        progress.Background = new SolidColorBrush(Color.FromRgb(69,74,82)); progress.Foreground = Orange;
        progressLine.Children.Add(progress);
        percentLabel.FontSize = 15; percentLabel.Foreground = Brushes.White;
        percentLabel.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetColumn(percentLabel,1); progressLine.Children.Add(percentLabel);
        body.Children.Add(MakeLogExpander());
        UpdateProgress(0);
        ApplyTheme();
    }
    void UpdateProgress(int pct)
    {
        if(stage != 1) return;
        progress.Value = pct; percentLabel.Text = pct + "%";
        steps.Children.Clear();
        var labels = Remove ? removeSteps : installSteps;
        int active = pct < 20 ? 0 : pct < 40 ? 1 : pct < 60 ? 2 : pct < 78 ? 3 : labels.Length - 1;
        for(int i=0;i<labels.Length;i++)
        {
            bool done = i < active; bool current = i == active;
            var row = new DockPanel { Margin = new Thickness(0,0,0,15) };
            var circle = new Border { Width = 23, Height = 23, CornerRadius = new CornerRadius(12),
                Background = done ? Green : Brushes.Transparent,
                BorderBrush = current ? Orange : (done ? Green : Muted), BorderThickness = new Thickness(current ? 2 : 1) };
            if(done) circle.Child = new TextBlock { Text = "✓", FontWeight = FontWeights.Bold, FontSize = 14, Foreground = Brushes.White, HorizontalAlignment = HorizontalAlignment.Center };
            row.Children.Add(circle);
            row.Children.Add(new TextBlock { Text = "  " + labels[i], Foreground = Ink, FontSize = 15, TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center });
            steps.Children.Add(row);
        }
    }
    void RenderComplete(string message, bool success)
    {
        stage = 2; stageHost.Children.Clear(); actionsHost.Children.Clear(); contentScroll.ScrollToTop();
        var body = Body(); body.Margin = new Thickness(43,12,43,20); stageHost.Children.Add(body);
        var ring = new Border { Width = 72, Height = 72, BorderBrush = success ? Green : Orange, BorderThickness = new Thickness(5), CornerRadius = new CornerRadius(36), HorizontalAlignment = HorizontalAlignment.Center };
        ring.Child = new TextBlock { Text = success ? "✓" : "!", FontSize = 43, FontWeight = FontWeights.Bold, Foreground = success ? Green : Orange, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        body.Children.Add(ring);
        var title = Text(success ? (Remove ? "Serviço removido!" : "Instalação concluída!") : "Operação não concluída",23,true);
        title.Margin = new Thickness(0,20,0,12); body.Children.Add(title);
        var description = Text(message,15,false,Muted); description.LineHeight = 24;
        body.Children.Add(description);
        var info = new Border { Margin = new Thickness(0,18,0,12), Padding = new Thickness(14),
            CornerRadius = new CornerRadius(9), BorderBrush = new SolidColorBrush(Color.FromRgb(69,79,91)),
            BorderThickness = new Thickness(1), Background = new SolidColorBrush(Color.FromRgb(20,25,32)) };
        var lines = new StackPanel();
        if(success && !Remove)
        {
            lines.Children.Add(InfoLine("⚙", "Serviço: NEXFIS"));
            lines.Children.Add(InfoLine("▶", "Status: Em execução"));
            lines.Children.Add(InfoLine("⏻", "Inicialização: Automática"));
            lines.Children.Add(InfoLine("↗", "Acesso: http://localhost:4100", B(59,164,255)));
        }
        else if(success)
        {
            lines.Children.Add(InfoLine("▤", "Banco SQLite preservado"));
            lines.Children.Add(InfoLine("✓", "Histórico de validações preservado", Green));
            lines.Children.Add(InfoLine("✓", "Arquivos do sistema preservados", Green));
        }
        if (success) { info.Child = lines; body.Children.Add(info); }
        body.Children.Add(MakeLogExpander());
        var finish = ActionButton("Concluir",Orange,Brushes.White);
        finish.Margin = new Thickness(0,0,0,6); finish.Click += (_,_) => Close(); actionsHost.Children.Add(finish);
        ApplyTheme();
    }
    void Log(string message)
    {
        var entry = $"[{DateTime.Now:HH:mm:ss}] {message}";
        Directory.CreateDirectory(Path.GetDirectoryName(LogPath)!);
        File.AppendAllText(LogPath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {message}\n", Encoding.UTF8);
        Dispatcher.Invoke(() => {
            sessionLog.AppendLine(entry);
            if(currentLogViewer != null) { currentLogViewer.Text = sessionLog.ToString(); }
        });
    }
    void Set(string message, int pct, string extra = "") { Dispatcher.Invoke(() => { status.Text = message; detail.Text = extra; UpdateProgress(pct); if(pct == 100) RenderComplete(extra.Length > 0 ? extra : message, true); }); Log(message + " " + extra); }
    static async Task<(int Code,string Output)> Run(string cmd, string args, string dir)
    {
        var psi = new ProcessStartInfo(cmd,args) { WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException("Falha ao iniciar " + cmd);
        var stdout = proc.StandardOutput.ReadToEndAsync(); var stderr = proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync(); return (proc.ExitCode, (await stdout) + "\n" + (await stderr));
    }
    static async Task<string?> Service()
    {
        foreach (var name in new[] { "nexfis.exe", "nexfisexe.exe", "NEXFIS" })
        {
            var query = await Run("sc.exe", $"query \"{name}\"", Environment.SystemDirectory);
            if (query.Code == 0) return name;
            if (query.Code != 1060) throw new InvalidOperationException(query.Output.Trim());
        }
        return null;
    }
    static void Copy(string src, string dest)
    {
        Directory.CreateDirectory(dest);
        foreach (var file in Directory.EnumerateFiles(src))
            File.Copy(file, Path.Combine(dest, Path.GetFileName(file)));
        foreach (var dir in Directory.EnumerateDirectories(src))
            Copy(dir, Path.Combine(dest, Path.GetFileName(dir)));
    }

    void CopyNewInstallation()
    {
        var sourceSystem = Path.Combine(Source, "sistema");
        var sourceRuntime = Path.Combine(Source, "runtime");
        if (!File.Exists(Path.Combine(sourceRuntime, "node.exe")) ||
            !File.Exists(Path.Combine(sourceSystem, "node_modules", "node-windows", "package.json")))
            throw new FileNotFoundException("Extraia o ZIP completo com o Node.js e as dependências.");

        // Copy only the application and its runtime. The destination becomes
        // visible after the copy completes, so a failed copy can be retried.
        var staging = Dest + ".instalando-" + Guid.NewGuid().ToString("N");
        try
        {
            var destinationSystem = Path.Combine(staging, "sistema");
            Directory.CreateDirectory(destinationSystem);
            foreach (var name in new[] { "package.json", "package-lock.json", "server.js" })
                File.Copy(Path.Combine(sourceSystem, name), Path.Combine(destinationSystem, name));
            foreach (var name in new[] { "lib", "public", "windows-service", "node_modules" })
                Copy(Path.Combine(sourceSystem, name), Path.Combine(destinationSystem, name));
            Copy(sourceRuntime, Path.Combine(staging, "runtime"));
            if (Directory.Exists(Dest)) Directory.Delete(Dest);
            Directory.Move(staging, Dest);
        }
        finally
        {
            if (Directory.Exists(staging)) Directory.Delete(staging, recursive: true);
        }
    }
    bool ConfirmRemoval()
    {
        bool accepted = false;
        var dialog = new Window {
            Title = "Confirmar remoção — NEXFIS",
            Owner = this, WindowStartupLocation = WindowStartupLocation.CenterOwner,
            WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.NoResize,
            ShowInTaskbar = false, Width = 420, SizeToContent = SizeToContent.Height,
            MaxHeight = SystemParameters.WorkArea.Height,
            Background = new SolidColorBrush(Color.FromRgb(12,16,23)),
            Foreground = Brushes.White, FontFamily = new FontFamily("Segoe UI")
        };
        var border = new Border {
            BorderBrush = new SolidColorBrush(Color.FromRgb(77,89,105)),
            BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(12),
            Background = new SolidColorBrush(Color.FromRgb(17,23,32)), Padding = new Thickness(24)
        };
        dialog.Content = border;
        var layout = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        border.Child = new ScrollViewer { Content = layout, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
        var warning = new Border {
            Width = 52, Height = 52, CornerRadius = new CornerRadius(26),
            BorderThickness = new Thickness(3), BorderBrush = Orange,
            HorizontalAlignment = HorizontalAlignment.Center,
            Child = new TextBlock { Text = "!", FontSize = 30, FontWeight = FontWeights.Bold,
                Foreground = Orange, HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center }
        };
        layout.Children.Add(warning);
        var title = Text("Remover serviço NEXFIS?", 21, true);
        title.Margin = new Thickness(0,15,0,9);
        layout.Children.Add(title);
        var description = Text("O serviço do Windows será removido. O sistema, o banco SQLite e o histórico serão preservados.", 14, false, Muted);
        description.LineHeight = 21;
        layout.Children.Add(description);
        var actions = new Grid { Margin = new Thickness(0,24,0,0) };
        actions.ColumnDefinitions.Add(new ColumnDefinition());
        actions.ColumnDefinitions.Add(new ColumnDefinition());
        layout.Children.Add(actions);
        var cancelButton = ActionButton("Cancelar", new SolidColorBrush(Color.FromRgb(43,52,65)), Brushes.White);
        cancelButton.Height = 44; cancelButton.FontSize = 14; cancelButton.Margin = new Thickness(0,0,7,0);
        cancelButton.Click += (_,_) => dialog.Close();
        actions.Children.Add(cancelButton);
        var confirmButton = ActionButton("Confirmar remoção", new SolidColorBrush(Color.FromRgb(190,35,43)), Brushes.White);
        confirmButton.Height = 44; confirmButton.FontSize = 14; confirmButton.Margin = new Thickness(7,0,0,0);
        confirmButton.Click += (_,_) => { accepted = true; dialog.Close(); };
        Grid.SetColumn(confirmButton,1); actions.Children.Add(confirmButton);
        dialog.KeyDown += (_,e) => { if(e.Key == System.Windows.Input.Key.Escape) dialog.Close(); };
        StyleButton(cancelButton); StyleButton(confirmButton);
        dialog.ShowDialog();
        return accepted;
    }
    async void Execute(object sender,RoutedEventArgs e)
    {
        if(Remove && !ConfirmRemoval()) return;
        start.IsEnabled=false;
        RenderProgress();
        try
        {
            if(Remove)
            {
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
                if(await Service()!=null) throw new InvalidOperationException("Serviço marcado para remoção. Reinicie o Windows.");
                else Set("Serviço removido com sucesso! Dados preservados.",100);
                return;
            }
            Set("Verificando instalação...",10);
            var existingServer = Path.Combine(Dest,"sistema","server.js");
            var sourceServer = Path.Combine(Source,"sistema","server.js");
            var existingService = await Service();
            if(existingService != null)
                throw new InvalidOperationException("O serviço NEXFIS já está registrado (" + existingService + "). Nenhum arquivo foi alterado.");
            if(File.Exists(existingServer))
            {
                var existingPackage = Path.Combine(Dest,"sistema","package.json");
                var existingInstaller = Path.Combine(Dest,"sistema","windows-service","install.js");
                if(!File.Exists(existingPackage) || !File.Exists(existingInstaller))
                    throw new InvalidOperationException("A pasta C:\\NEXFIS contém arquivos incompletos. Nenhum dado foi alterado.");
                Set("Arquivos existentes identificados. Preservando a instalação...",25);
                Log("Instalação reaproveitada em C:\\NEXFIS; cópia de arquivos ignorada.");
            }
            else
            {
                if(!File.Exists(sourceServer))
                    throw new FileNotFoundException("Não encontrei sistema\\server.js no pacote nem em C:\\NEXFIS. Extraia o pacote completo.");
                if(Directory.Exists(Dest) && Directory.EnumerateFileSystemEntries(Dest).Any())
                    throw new InvalidOperationException("A pasta C:\\NEXFIS contém arquivos não reconhecidos. Por segurança, nenhum arquivo foi sobrescrito.");
                Set("Copiando arquivos...",25);
                await Task.Run(CopyNewInstallation);
            }
            Set("Verificando dependências locais...",55);
            var system = Path.Combine(Dest, "sistema");
            var localNode = Path.Combine(Dest, "runtime", "node.exe");
            // Earlier installations can continue using their existing Node.js.
            var node = File.Exists(localNode) ? localNode : "node.exe";
            if (!File.Exists(Path.Combine(system, "node_modules", "node-windows", "package.json")))
                throw new InvalidOperationException("As dependências da instalação existente não foram encontradas.");
            var check = await Run(node, "-e \"require('node:sqlite')\"", system);
            if (check.Code != 0) throw new InvalidOperationException("O NEXFIS precisa de Node.js 22.13 ou superior.");
            Set("Registrando serviço...",70);
            var wrapper = Path.Combine(system, "daemon", "nexfis.exe");
            var wrapperConfig = Path.ChangeExtension(wrapper, ".xml");
            // A previous removal unregisters the service but retains its
            // WinSW configuration, including the data path and Node executable.
            var install = File.Exists(wrapper) && File.Exists(wrapperConfig)
                ? await Run(wrapper, "install", Path.GetDirectoryName(wrapper)!)
                : await Run(node, @"windows-service\install.js", system);
            Log(install.Output);
            if (install.Code != 0) throw new InvalidOperationException("Falha ao registrar o serviço do Windows.");
            string? service=null;
            for(int i=0;i<45 && service==null;i++) { service=await Service(); if(service==null) await Task.Delay(1000); }
            if(service==null) throw new InvalidOperationException("Serviço não registrado.");
            var config = await Run("sc.exe", $"config \"{service}\" start= auto", Dest);
            Log(config.Output);
            if (config.Code != 0) throw new InvalidOperationException("Falha ao configurar a inicialização automática.");
            Set("Verificando servidor...",85);
            Log((await Run("sc.exe",$"start \"{service}\"",Dest)).Output);
            using var http=new HttpClient { Timeout=TimeSpan.FromSeconds(3) };
            bool healthy=false;
            for(int i=0;i<30 && !healthy;i++)
            {
                try
                {
                    using var response = await http.GetAsync("http://127.0.0.1:4100/api/health");
                    if (response.IsSuccessStatusCode)
                    {
                        using var payload = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                        var result = payload.RootElement;
                        healthy = result.ValueKind == JsonValueKind.Object &&
                            result.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True &&
                            result.TryGetProperty("version", out var version) && version.ValueKind == JsonValueKind.String;
                    }
                }
                catch (HttpRequestException) {}
                catch (TaskCanceledException) {}
                catch (JsonException) {}
                if(!healthy) await Task.Delay(1000);
            }
            if(!healthy) throw new InvalidOperationException("Serviço registrado, mas não respondeu em localhost:4100.");
            Set("NEXFIS instalado e funcionando!",100,"http://localhost:4100");
        }
        catch(Exception ex) { Log(ex.ToString()); RenderComplete(ex.Message + "  Diagnóstico: " + LogPath, false); }
        finally { start.IsEnabled=true; }
    }
}
