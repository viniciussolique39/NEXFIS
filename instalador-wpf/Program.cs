using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Xml.Linq;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;

namespace NexfisInstaller;

public sealed class Program : Application
{
    [STAThread]
    public static void Main()
    {
        using var instance = new Mutex(true, @"Global\NEXFIS-Setup", out var first);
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
    // Versão do sistema que este instalador entrega (igual ao BUILD do server.js).
    const string Build = "1.3.2";
    // Pasta do pacote: ao lado do .exe (pacote em ZIP) ou extraída do próprio .exe (instalador único).
    string Source = AppContext.BaseDirectory;
    string? extractedPackage;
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
    readonly StackPanel actionsHost = new() { Orientation = Orientation.Horizontal };
    Border? brandRail;
    Border? footerBar;
    readonly ScrollViewer contentScroll;
    int stage = 0;
    bool lightMode = false;
    Border? windowFrame;
    Border? summaryCard;
    Grid? titleBar;
    TextBlock? versionLabel;
    Button? themeToggle;
    Button? closeButton;
    static Brush B(byte r, byte g, byte b) => new SolidColorBrush(Color.FromRgb(r,g,b));
    Brush Surface => lightMode ? B(247,249,252) : B(35,36,40);
    Brush SurfaceAlt => lightMode ? B(234,239,246) : B(26,27,32);
    Brush FrameStroke => lightMode ? B(201,210,222) : B(53,58,67);
    Brush CardStroke => lightMode ? B(214,222,233) : B(48,53,62);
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
        if(windowFrame != null) { windowFrame.Background = Surface; windowFrame.BorderBrush = FrameStroke; }
        if(titleBar != null) titleBar.Background = SurfaceAlt;
        if(themeToggle != null) { themeToggle.Content = lightMode ? "☾" : "☀"; themeToggle.Foreground = Ink; }
        if (versionLabel != null) versionLabel.Foreground = SecondaryInk;
        if (summaryCard != null) { summaryCard.BorderBrush = CardStroke; summaryCard.Background = SurfaceAlt; }
        if (footerBar != null) footerBar.Background = SurfaceAlt;
        if (brandRail != null) brandRail.Background = lightMode ? B(225,232,241) : B(29,30,35);
        void Walk(DependencyObject parent)
        {
            for(int i=0;i<System.Windows.Media.VisualTreeHelper.GetChildrenCount(parent);i++)
            {
                var child = System.Windows.Media.VisualTreeHelper.GetChild(parent,i);
                if (child == closeButton) continue;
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
    ScrollViewer? liveLogScroll;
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
    readonly string[] installSteps = { "Validação do ambiente", "Banco de dados", "Cópia de segurança", "Preparação dos dados", "Instalação do sistema", "Proteção do sistema" };
    readonly string[] removeSteps = { "Localizando o serviço do NEXFIS", "Parando o serviço do NEXFIS", "Removendo o registro do serviço", "Verificando a remoção" };
    static readonly Brush Muted = new SolidColorBrush(Color.FromRgb(190,198,207));
    static readonly Brush Green = new SolidColorBrush(Color.FromRgb(28,188,83));
    public InstallerWindow()
    {
        Title = Remove ? "NEXFIS — Desinstalador" : "NEXFIS — Instalador";
        Width = 660; Height = Math.Min(565, SystemParameters.WorkArea.Height); MinWidth = 460; MinHeight = 340;
        MaxWidth = 980; MaxHeight = 850; ResizeMode = ResizeMode.CanResize;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        WindowStyle = WindowStyle.None;
        // Draw the title bar in the client area while retaining resize handles.
        WindowChrome.SetWindowChrome(this, new WindowChrome {
            CaptionHeight = 0,
            GlassFrameThickness = new Thickness(0),
            ResizeBorderThickness = new Thickness(5),
            CornerRadius = new CornerRadius(12),
            UseAeroCaptionButtons = false
        });
        Background = new SolidColorBrush(Color.FromRgb(9,12,17));
        Foreground = Brushes.White; FontFamily = new FontFamily("Segoe UI");
        UseLayoutRounding = true;
        var frame = new Border { BorderBrush = FrameStroke, BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(12), Background = new SolidColorBrush(Color.FromRgb(11,15,21)) };
        Content = frame; windowFrame = frame;
        var root = new Grid { ClipToBounds = true }; frame.Child = root;
        var main = new Grid();
        root.Children.Add(main);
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
        brand.Children.Add(new TextBlock { Text = Remove ? "  NEXFIS — Desinstalador" : "  NEXFIS — Instalador", FontSize = 14, Foreground = Orange, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
        var x = new Button {
            Content = new System.Windows.Shapes.Path {
                Width = 14, Height = 14, Data = Geometry.Parse("M 2,2 L 12,12 M 12,2 L 2,12"),
                Stroke = Brushes.White, StrokeThickness = 2,
                StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round
            },
            Background = B(185, 40, 52),
            Width = 36, Height = 32, ToolTip = "Fechar"
        };
        closeButton = x;
        StyleButton(x);
        System.Windows.Automation.AutomationProperties.SetName(x, "Fechar");
        x.MouseEnter += (_, _) => x.Background = B(204, 47, 59);
        x.MouseLeave += (_, _) => x.Background = B(185, 40, 52);
        x.Click += (_,_) => { if(stage != 1) Close(); else MessageBox.Show("Aguarde a operação terminar para fechar.", "NEXFIS"); };
        Grid.SetColumn(x,2); top.Children.Add(x);
        themeToggle = new Button {
            Content = "☀", FontSize = 20, Foreground = Brushes.White,
            Background = Brushes.Transparent, Width = 36, Height = 32,
            ToolTip = "Alternar tema claro/escuro"
        };
        StyleButton(themeToggle);
        System.Windows.Automation.AutomationProperties.SetName(themeToggle, "Alternar tema claro/escuro");
        themeToggle.MouseEnter += (_, _) => themeToggle.Background = lightMode ? B(218,226,236) : B(47,49,56);
        themeToggle.MouseLeave += (_, _) => themeToggle.Background = Brushes.Transparent;
        themeToggle.Click += (_,_) => ToggleTheme();
        Grid.SetColumn(themeToggle,1); top.Children.Add(themeToggle);
        contentScroll = new ScrollViewer {
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Background = Brushes.Transparent,
            Content = stageHost
        };
        var content = new Grid();
        content.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(104) });
        content.ColumnDefinitions.Add(new ColumnDefinition());
        Grid.SetRow(content, 1);
        main.Children.Add(content);

        var wordmark = new TextBlock {
            Text = "NEXFIS", FontSize = 31, FontWeight = FontWeights.Black,
            Foreground = Brushes.White, Margin = new Thickness(0,16,0,0),
            LayoutTransform = new RotateTransform(-90)
        };
        var identity = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        identity.Children.Add(IconTile("N", Orange, Brushes.Black, 46));
        identity.Children.Add(wordmark);
        brandRail = new Border { Child = identity, BorderThickness = new Thickness(0,0,1,0), BorderBrush = B(67,65,67) };
        content.Children.Add(brandRail);
        Grid.SetColumn(contentScroll, 1);
        content.Children.Add(contentScroll);

        var bottom = new Grid { MinHeight = 54 };
        bottom.ColumnDefinitions.Add(new ColumnDefinition());
        bottom.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var footer = new TextBlock {
            Text = "v" + Build, FontSize = 12, Foreground = Muted,
            VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(17,0,0,0)
        };
        bottom.Children.Add(footer);
        actionsHost.Margin = new Thickness(10,9,15,9);
        Grid.SetColumn(actionsHost, 1);
        bottom.Children.Add(actionsHost);
        footerBar = new Border { Child = bottom, BorderBrush = B(67,65,67), BorderThickness = new Thickness(0,1,0,0) };
        Grid.SetRow(footerBar, 2);
        main.Children.Add(footerBar);
        versionLabel = footer;
        Closing += (_, e) => { if (stage == 1) e.Cancel = true; };
        RenderWelcome();
        ApplyTheme();
    }
    TextBlock Text(string value, int fontSize, bool bold = false, Brush? color = null) => new()
    {
        Text = value, FontSize = fontSize, FontWeight = bold ? FontWeights.Bold : FontWeights.Normal,
        Foreground = color ?? Brushes.White, TextWrapping = TextWrapping.Wrap,
        HorizontalAlignment = HorizontalAlignment.Stretch, TextAlignment = TextAlignment.Left
    };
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
        var button = new Button { Content = label, Height = 36, FontSize = 14, FontWeight = FontWeights.SemiBold,
            Foreground = fg, Background = bg, BorderThickness = new Thickness(0),
            Cursor = System.Windows.Input.Cursors.Hand };
        StyleButton(button);
        button.MinWidth = 94;
        return button;
    }
    StackPanel Body() => new() { HorizontalAlignment = HorizontalAlignment.Stretch, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(24,22,24,24) };
    void RenderWelcome()
    {
        stage = 0; stageHost.Children.Clear(); actionsHost.Children.Clear(); contentScroll.ScrollToTop();
        var body = Body(); stageHost.Children.Add(body);
        var title = Text(Remove ? "Pronto para desinstalar" : "Verificando instalação", 23, true, Orange);
        body.Children.Add(title);
        body.Children.Add(new Border {
            Height = 2, Background = B(79,74,71), Margin = new Thickness(0,14,0,16)
        });
        var description = Text(Remove
            ? "Selecione Desinstalar para remover o serviço do Windows."
            : "Consultando o serviço NEXFIS no Windows.", 14, false, Muted);
        description.Margin = new Thickness(0,0,0,20);
        body.Children.Add(description);
        body.Children.Add(InfoLine("✓", "Banco SQLite e histórico preservados", Green));
        body.Children.Add(InfoLine("•", Remove ? @"Arquivos mantidos em C:\NEXFIS" : "Portal local: http://localhost:4100"));

        var close = ActionButton("Cancelar", B(43,52,65), Brushes.White);
        close.Margin = new Thickness(0,0,8,0);
        close.Click += (_,_) => Close();
        actionsHost.Children.Add(close);
        start.Content = Remove ? "Desinstalar" : "Verificando…";
        start.IsEnabled = Remove;
        start.Height = 36;
        start.MinWidth = 118;
        start.FontSize = 14;
        start.FontWeight = FontWeights.Bold;
        start.Background = Orange;
        start.Foreground = Brushes.Black;
        start.Click += Execute;
        StyleButton(start);
        actionsHost.Children.Add(start);
        if (!Remove) Loaded += DetectInstallation;
        ApplyTheme();

        async void DetectInstallation(object sender, RoutedEventArgs e)
        {
            Loaded -= DetectInstallation;
            try
            {
                var installed = await Service() != null;
                title.Text = installed ? "Pronto para atualizar" : "Pronto para instalar";
                description.Text = installed
                    ? "Selecione Atualizar para atualizar o NEXFIS instalado."
                    : "Selecione Instalar para configurar o serviço do Windows.";
                start.Content = installed ? "Atualizar" : "Instalar";
                start.IsEnabled = true;
            }
            catch
            {
                title.Text = "Não foi possível verificar a instalação";
                description.Text = "Feche esta janela e abra o instalador novamente para consultar o serviço NEXFIS.";
                start.Visibility = Visibility.Collapsed;
            }
        }
    }
    void RenderProgress()
    {
        stage = 1; stageHost.Children.Clear(); actionsHost.Children.Clear(); contentScroll.ScrollToTop();
        var body = Body();
        stageHost.Children.Add(body);
        headerTitle.Text = Remove ? "Removendo o NEXFIS" : $"Etapa 1 de {installSteps.Length} — Validação do ambiente";
        headerTitle.FontSize = 23; headerTitle.FontWeight = FontWeights.Bold; headerTitle.Foreground = Orange;
        headerTitle.Margin = new Thickness(0,0,0,14);
        body.Children.Add(headerTitle);
        steps.Children.Clear();
        var progressLine = new Grid { Margin = new Thickness(0,0,0,19) };
        progressLine.ColumnDefinitions.Add(new ColumnDefinition()); progressLine.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(55) });
        body.Children.Add(progressLine);
        progress.Height = 8; progress.Margin = new Thickness(0,0,0,0);
        progress.Background = new SolidColorBrush(Color.FromRgb(69,74,82)); progress.Foreground = Orange;
        progressLine.Children.Add(progress);
        percentLabel.FontSize = 15; percentLabel.Foreground = Brushes.White;
        percentLabel.HorizontalAlignment = HorizontalAlignment.Right;
        Grid.SetColumn(percentLabel,1); progressLine.Children.Add(percentLabel);
        if (Remove)
        {
            body.Children.Add(steps);
            body.Children.Add(MakeLogExpander());
        }
        else
        {
            status.TextWrapping = TextWrapping.Wrap;
            status.Margin = new Thickness(0,0,0,12);
            body.Children.Add(status);
            currentLogViewer = new TextBlock {
                TextWrapping = TextWrapping.Wrap, FontFamily = new FontFamily("Consolas"),
                FontSize = 12, Padding = new Thickness(10)
            };
            liveLogScroll = new ScrollViewer {
                Content = currentLogViewer, MaxHeight = 270,
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto
            };
            body.Children.Add(liveLogScroll);
            actionsHost.Children.Add(new TextBlock {
                Text = "Operação em andamento", Foreground = SecondaryInk,
                VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0,8,0,8)
            });
        }
        UpdateProgress(0);
        ApplyTheme();
    }
    void UpdateProgress(int pct)
    {
        if(stage != 1) return;
        progress.Value = pct; percentLabel.Text = pct + "%";
        if (!Remove) return;
        steps.Children.Clear();
        var labels = removeSteps;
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
        liveLogScroll = null;
        stage = 2; stageHost.Children.Clear(); actionsHost.Children.Clear(); contentScroll.ScrollToTop();
        var body = Body(); stageHost.Children.Add(body);
        var ring = new Border { Width = 72, Height = 72, BorderBrush = success ? Green : Orange, BorderThickness = new Thickness(5), CornerRadius = new CornerRadius(36), HorizontalAlignment = HorizontalAlignment.Left };
        ring.Child = new TextBlock { Text = success ? "✓" : "!", FontSize = 43, FontWeight = FontWeights.Bold, Foreground = success ? Green : Orange, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        body.Children.Add(ring);
        var title = Text(success ? (Remove ? "Serviço removido!" : "Instalação concluída!") : "Operação não concluída",23,true);
        title.Margin = new Thickness(0,20,0,12); body.Children.Add(title);
        var description = Text(message,15,false,Muted); description.LineHeight = 24;
        body.Children.Add(description);
        var info = new Border { Margin = new Thickness(0,18,0,12), Padding = new Thickness(14),
            CornerRadius = new CornerRadius(9), BorderBrush = CardStroke,
            BorderThickness = new Thickness(1), Background = SurfaceAlt };
        summaryCard = info;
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
        var finish = ActionButton("Concluir", Orange, Brushes.Black);
        finish.Click += (_,_) => Close(); actionsHost.Children.Add(finish);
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
            liveLogScroll?.ScrollToEnd();
        });
    }
    void Set(string message, int pct, string extra = "") { Dispatcher.Invoke(() => { status.Text = message; detail.Text = extra; UpdateProgress(pct); if(pct == 100) RenderComplete(extra.Length > 0 ? extra : message, true); }); Log(message + " " + extra); }
    void Phase(int number, string message)
    {
        Dispatcher.Invoke(() => {
            headerTitle.Text = $"Etapa {number} de {installSteps.Length} — {installSteps[number - 1]}";
            status.Foreground = SecondaryInk;
        });
        Log($"Etapa {number} de {installSteps.Length} — {installSteps[number - 1]}");
        Set(message, (number * 2 - 1) * 50 / installSteps.Length);
    }

    // Instalador único: o pacote (sistema + Node.js) vai embutido no .exe e é extraído numa
    // pasta temporária. Se o .exe estiver ao lado de um pacote extraído, usa esse pacote.
    void PreparePackage()
    {
        if (File.Exists(Path.Combine(Source, "sistema", "server.js"))) return;
        using var stream = typeof(InstallerWindow).Assembly.GetManifestResourceStream("pacote.zip");
        if (stream == null) return;
        var folder = Path.Combine(Path.GetTempPath(), "NEXFIS-instalador-" + Guid.NewGuid().ToString("N"));
        ZipFile.ExtractToDirectory(stream, folder);
        extractedPackage = folder;
        Source = folder;
        Log("Pacote extraído em " + folder);
    }
    void CleanPackage()
    {
        if (extractedPackage == null) return;
        try { Directory.Delete(extractedPackage, recursive: true); }
        catch (Exception ex) { Log("Não foi possível apagar a pasta temporária: " + ex.Message); }
    }

    static async Task<bool> PortalAnswers()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
        try { using var r = await http.GetAsync("http://127.0.0.1:4100/api/health"); return r.IsSuccessStatusCode; }
        catch (HttpRequestException) { return false; }
        catch (TaskCanceledException) { return false; }
    }
    static async Task<bool> ServiceRunning(string service) =>
        (await Run("sc.exe", $"query \"{service}\"", Environment.SystemDirectory)).Output.Contains("RUNNING", StringComparison.OrdinalIgnoreCase);

    static async Task Icacls(params string[] args)
    {
        var psi = new ProcessStartInfo("icacls.exe") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var proc = Process.Start(psi)!;
        var output = await proc.StandardOutput.ReadToEndAsync() + await proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync();
        if (proc.ExitCode != 0) throw new InvalidOperationException("icacls " + string.Join(' ', args) + ": " + output.Trim());
    }

    // Proteção do sistema (mesma do aplicar-seguranca.ps1): o serviço passa a rodar numa conta
    // virtual sem privilégios, só administradores alteram C:\NEXFIS e só o serviço lê o banco.
    // Se o NEXFIS não responder com a conta restrita, volta para LocalSystem e avisa.
    async Task<bool> Harden(string service, string data)
    {
        var account = @"NT SERVICE\" + service;
        var temp = Path.Combine(Path.GetDirectoryName(data)!, "temp");
        var daemon = Path.Combine(Dest, "sistema", "daemon");
        var config = new[] { "nexfis.xml", "nexfisexe.xml" }.Select(n => Path.Combine(daemon, n)).FirstOrDefault(File.Exists);
        const string admins = "*S-1-5-32-544", system = "*S-1-5-18", users = "*S-1-5-32-545";
        try
        {
            Set("Restringindo as permissões das pastas...", 93);
            string[] program = { "/inheritance:r", "/grant:r", admins + ":(OI)(CI)F", system + ":(OI)(CI)F", users + ":(OI)(CI)RX", account + ":(OI)(CI)RX" };
            await Icacls(new[] { Dest }.Concat(program).ToArray());
            await Icacls(Dest, "/reset", "/T", "/C", "/Q");
            await Icacls(new[] { Dest }.Concat(program).ToArray());
            await Icacls(daemon, "/grant", account + ":(OI)(CI)M");
            // Banco, pasta temporária e cópias de segurança: só administradores, sistema e o serviço.
            foreach (var folder in new[] { data, temp, Path.Combine(Dest, "backups") })
            {
                Directory.CreateDirectory(folder);
                string[] grant = { "/inheritance:r", "/grant:r", admins + ":(OI)(CI)F", system + ":(OI)(CI)F", account + ":(OI)(CI)M" };
                await Icacls(new[] { folder }.Concat(grant).ToArray());
                await Icacls(folder, "/reset", "/T", "/C", "/Q");
                await Icacls(new[] { folder }.Concat(grant).ToArray());
            }
            if (config == null) throw new FileNotFoundException("Configuração do serviço não encontrada em " + daemon);
            var xml = XDocument.Load(config);
            foreach (var name in new[] { "TEMP", "TMP" })
            {
                var env = xml.Root!.Elements("env").FirstOrDefault(e => (string?)e.Attribute("name") == name);
                if (env == null) xml.Root.Add(env = new XElement("env", new XAttribute("name", name)));
                env.SetAttributeValue("value", temp);
            }
            xml.Save(config);
            Set("Trocando a conta do serviço para uma conta sem privilégios...", 96);
            await StopService(service);
            var change = await Run("sc.exe", $"config \"{service}\" obj= \"{account}\"", Environment.SystemDirectory);
            if (change.Code != 0) throw new InvalidOperationException(change.Output.Trim());
            await Run("sc.exe", $"start \"{service}\"", Environment.SystemDirectory);
            await WaitForPortal(Build);
            Log("Serviço rodando como " + account);
            return true;
        }
        catch (Exception ex)
        {
            Log("Proteção não aplicada: " + ex);
            try { await StopService(service); } catch (Exception stop) { Log(stop.Message); }
            await Run("sc.exe", $"config \"{service}\" obj= LocalSystem", Environment.SystemDirectory);
            await Run("sc.exe", $"start \"{service}\"", Environment.SystemDirectory);
            await WaitForPortal();
            return false;
        }
    }

    async Task BackupDatabase(string database, string node, string backup, string workingDirectory)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(backup)!);
        var result = await Run(node, $"-e \"const d=new (require('node:sqlite').DatabaseSync)(process.argv[1]);d.prepare('VACUUM INTO ?').run(process.argv[2]);d.close()\" \"{database}\" \"{backup}\"", workingDirectory);
        if (result.Code != 0 || !File.Exists(backup))
            throw new IOException("Não foi possível fazer o backup SQLite. " + result.Output);
        Log("Backup SQLite concluído: " + backup);
    }
    static async Task<(int Code,string Output)> Run(string cmd, string args, string dir, string? dataDirectory = null)
    {
        var psi = new ProcessStartInfo(cmd,args) { WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        if (dataDirectory != null) psi.Environment["XML_VALIDATOR_DATA_DIR"] = dataDirectory;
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
            foreach (var name in new[] { "package.json", "package-lock.json", "server.js", "LICENSE" })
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
            WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.NoResize, AllowsTransparency = true,
            ShowInTaskbar = false, Width = 420, SizeToContent = SizeToContent.Height,
            MaxHeight = SystemParameters.WorkArea.Height,
            Background = Brushes.Transparent,
            Foreground = Ink, FontFamily = new FontFamily("Segoe UI")
        };
        var border = new Border {
            BorderBrush = FrameStroke,
            BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(12),
            Background = SurfaceAlt, Padding = new Thickness(24)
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
        var title = Text("Remover serviço NEXFIS?", 21, true, Orange);
        title.Margin = new Thickness(0,15,0,9);
        layout.Children.Add(title);
        var description = Text("O serviço do Windows será removido. O sistema, o banco SQLite e o histórico serão preservados.", 14, false, SecondaryInk);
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
        var confirmButton = ActionButton("Confirmar remoção", Orange, Brushes.Black);
        confirmButton.Height = 44; confirmButton.FontSize = 14; confirmButton.Margin = new Thickness(7,0,0,0);
        confirmButton.Click += (_,_) => { accepted = true; dialog.Close(); };
        Grid.SetColumn(confirmButton,1); actions.Children.Add(confirmButton);
        dialog.KeyDown += (_,e) => { if(e.Key == System.Windows.Input.Key.Escape) dialog.Close(); };
        StyleButton(cancelButton); StyleButton(confirmButton);
        dialog.ShowDialog();
        return accepted;
    }
    static async Task StopService(string service)
    {
        await Run("sc.exe", $"stop \"{service}\"", Environment.SystemDirectory);
        for (var attempt = 0; attempt < 30; attempt++)
        {
            var state = await Run("sc.exe", $"query \"{service}\"", Environment.SystemDirectory);
            if (state.Code == 0 && state.Output.Contains("STOPPED", StringComparison.OrdinalIgnoreCase)) return;
            await Task.Delay(1000);
        }
        throw new InvalidOperationException("O serviço não parou. A atualização foi interrompida.");
    }

    static async Task WaitForPortal(string? expectedBuild = null)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
        for (var attempt = 0; attempt < 30; attempt++)
        {
            try
            {
                using var response = await http.GetAsync("http://127.0.0.1:4100/api/health");
                if (response.IsSuccessStatusCode)
                {
                    using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                    var health = json.RootElement;
                    if (health.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.True &&
                        (expectedBuild == null || health.TryGetProperty("build", out var build) && build.GetString() == expectedBuild))
                        return;
                }
            }
            catch (HttpRequestException) {}
            catch (TaskCanceledException) {}
            catch (JsonException) {}
            await Task.Delay(1000);
        }
        throw new InvalidOperationException("O portal não respondeu com a versão esperada na porta 4100.");
    }

    static string DataPath(string product) =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), product, "data");

    static string ConfiguredData(XDocument? config, string installed, string fallback)
    {
        var value = config?.Descendants("env")
            .FirstOrDefault(e => (string?)e.Attribute("name") == "XML_VALIDATOR_DATA_DIR")?.Attribute("value")?.Value;
        return string.IsNullOrWhiteSpace(value) ? fallback : Path.TrimEndingDirectorySeparator(Path.GetFullPath(value, installed));
    }

    static bool IsLegacyData(string data) =>
        string.Equals(data, DataPath("XML Validator"), StringComparison.OrdinalIgnoreCase);

    static bool MoveLegacyData(string data, string destination)
    {
        if (!IsLegacyData(data) || !Directory.Exists(data)) return false;
        if (Directory.Exists(destination))
        {
            if (Directory.EnumerateFileSystemEntries(destination).Any())
                throw new IOException("Há dados nas pastas XML Validator e NEXFIS. O instalador preservou as duas pastas e não pode escolher qual banco usar.");
            Directory.Delete(destination);
        }
        Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
        Directory.Move(data, destination);
        return true;
    }

    static void SaveDataConfig(string wrapper, XDocument config, string data)
    {
        var env = config.Descendants("env")
            .FirstOrDefault(e => (string?)e.Attribute("name") == "XML_VALIDATOR_DATA_DIR");
        if (env == null)
        {
            env = new XElement("env", new XAttribute("name", "XML_VALIDATOR_DATA_DIR"));
            config.Root!.Add(env);
        }
        env.SetAttributeValue("value", data);
        var temporary = wrapper + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            config.Save(temporary);
            File.Move(temporary, wrapper, true);
        }
        finally { File.Delete(temporary); }
    }

    void RemoveEmptyLegacyRoot()
    {
        var root = Path.GetDirectoryName(DataPath("XML Validator"))!;
        try { Directory.Delete(root); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { Log("A pasta antiga não pôde ser removida."); }
    }

    async Task UpdateExisting(string service)
    {
        var sourceSystem = Path.Combine(Source, "sistema");
        var installed = Path.Combine(Dest, "sistema");
        var wrapper = Path.Combine(installed, "daemon", "nexfis.xml");
        var oldWrapper = Path.Combine(installed, "daemon", "nexfisexe.xml");
        if (!File.Exists(wrapper) && File.Exists(oldWrapper)) wrapper = oldWrapper;
        if (!File.Exists(wrapper))
            throw new InvalidOperationException("A configuração do serviço NEXFIS não foi encontrada.");
        var config = XDocument.Load(wrapper);
        var data = ConfiguredData(config, installed, DataPath("XML Validator"));
        var destinationData = IsLegacyData(data) ? DataPath("NEXFIS") : data;
        var originalConfig = File.ReadAllBytes(wrapper);
        bool migrated = false;
        bool configChanged = false;
        var root = Path.Combine(Dest, "backups", "atualizacao-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N")[..8]);
        var staged = Path.Combine(root, "novo");
        var previous = Path.Combine(root, "anterior");
        Directory.CreateDirectory(staged);
        Directory.CreateDirectory(previous);
        var files = new[] { "server.js", "package.json", "package-lock.json", "LICENSE" };
        var directories = new[] { "lib", "public", "windows-service", "node_modules" };
        var moved = new Stack<(string Destination,string Previous,bool Existed)>();
        bool stopped = false;
        try
        {
            Set("Preparando os arquivos da atualização...",15);
            await Task.Run(() => {
                foreach (var name in files) File.Copy(Path.Combine(sourceSystem,name),Path.Combine(staged,name));
                foreach (var name in directories) Copy(Path.Combine(sourceSystem,name),Path.Combine(staged,name));
            });
            Phase(2,"Localizando o banco e parando o serviço do Windows.");
            await StopService(service);
            stopped = true;
            var database = Path.Combine(Directory.Exists(data) ? data : destinationData,"NEXFIS.db");
            Phase(3,"Criando uma cópia de segurança antes da atualização.");
            if (File.Exists(database))
                await BackupDatabase(database, Path.Combine(Source,"runtime","node.exe"), Path.Combine(root,"NEXFIS.db"), installed);
            else Log("Nenhum banco SQLite existente para copiar.");
            Phase(4,"Preparando o diretório de dados e aplicando os arquivos da atualização.");
            if (IsLegacyData(data))
            {
                migrated = MoveLegacyData(data, destinationData);
                SaveDataConfig(wrapper, config, destinationData);
                configChanged = true;
            }
            foreach (var name in files.Concat(directories))
            {
                var destination = Path.Combine(installed,name);
                var saved = Path.Combine(previous,name);
                var directory = Directory.Exists(Path.Combine(staged,name));
                var exists = directory ? Directory.Exists(destination) : File.Exists(destination);
                Action<string,string> move = directory ? Directory.Move : File.Move;
                if (exists) move(destination,saved);
                moved.Push((destination,saved,exists));
                move(Path.Combine(staged,name),destination);
            }
            Phase(5,"Iniciando o serviço e verificando o portal em localhost:4100.");
            var startResult = await Run("sc.exe", $"start \"{service}\"", Environment.SystemDirectory);
            if (startResult.Code != 0) throw new InvalidOperationException(startResult.Output);
            Set("Conferindo o portal atualizado...",95);
            await WaitForPortal(Build);
            if (migrated) RemoveEmptyLegacyRoot();
            Phase(6,"Aplicando a proteção do sistema.");
            var hardened = await Harden(service, destinationData);
            Set("NEXFIS atualizado com sucesso.",100,"Backup anterior: " + root + (hardened ? "" : ProtectionWarning));
        }
        catch
        {
            if (stopped)
            {
                await StopService(service);
                while (moved.TryPop(out var entry))
                {
                    if (Directory.Exists(entry.Destination)) Directory.Move(entry.Destination,Path.Combine(staged,Path.GetFileName(entry.Destination)));
                    else if (File.Exists(entry.Destination)) File.Move(entry.Destination,Path.Combine(staged,Path.GetFileName(entry.Destination)));
                    if (entry.Existed)
                    {
                        if (Directory.Exists(entry.Previous)) Directory.Move(entry.Previous,entry.Destination);
                        else File.Move(entry.Previous,entry.Destination);
                    }
                }
                if (migrated) Directory.Move(destinationData, data);
                if (configChanged) File.WriteAllBytes(wrapper, originalConfig);
                var restart = await Run("sc.exe", $"start \"{service}\"", Environment.SystemDirectory);
                if (restart.Code != 0) throw new InvalidOperationException("Falha ao reiniciar a versão anterior. Backup: " + root + " " + restart.Output);
                await WaitForPortal();
                throw new InvalidOperationException("A atualização falhou. A versão anterior voltou a funcionar. Backup: " + root);
            }
            throw;
        }
    }

    const string ProtectionWarning = "  Atenção: a proteção extra (conta sem privilégios) não pôde ser aplicada; o NEXFIS funciona, mas veja o diagnóstico em " + @"C:\ProgramData\NEXFIS\instalador.log.";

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
            Phase(1,"Verificando a instalação e os arquivos do pacote.");
            await Task.Run(PreparePackage);
            // NEXFIS do Linux (WSL) ou outro programa usando a porta: não instala por cima.
            var current = await Service();
            if (await PortalAnswers() && (current == null || !await ServiceRunning(current)))
                throw new InvalidOperationException("Já existe um NEXFIS respondendo em localhost:4100 que não é o serviço do Windows (por exemplo, a versão Linux). Nada foi alterado.");
            var existingServer = Path.Combine(Dest,"sistema","server.js");
            var sourceServer = Path.Combine(Source,"sistema","server.js");
            var existingService = await Service();
            if (existingService != null)
            {
                if (!File.Exists(existingServer) || !File.Exists(sourceServer) ||
                    string.Equals(Path.GetFullPath(Source).TrimEnd(Path.DirectorySeparatorChar), Dest, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Extraia o pacote completo em uma pasta separada de C:\\NEXFIS.");
                await UpdateExisting(existingService);
                return;
            }
            if(File.Exists(existingServer))
            {
                var existingPackage = Path.Combine(Dest,"sistema","package.json");
                var existingInstaller = Path.Combine(Dest,"sistema","windows-service","install.js");
                if(!File.Exists(existingPackage) || !File.Exists(existingInstaller))
                    throw new InvalidOperationException("A pasta C:\\NEXFIS contém arquivos incompletos. Nenhum dado foi alterado.");
                Log("Arquivos existentes identificados.");
                Log("Instalação reaproveitada em C:\\NEXFIS; cópia de arquivos ignorada.");
            }
            else
            {
                if(!File.Exists(sourceServer))
                    throw new FileNotFoundException("Não encontrei sistema\\server.js no pacote nem em C:\\NEXFIS. Extraia o pacote completo.");
                if(Directory.Exists(Dest) && Directory.EnumerateFileSystemEntries(Dest).Any())
                    throw new InvalidOperationException("A pasta C:\\NEXFIS contém arquivos não reconhecidos. Por segurança, nenhum arquivo foi sobrescrito.");
                Set("Pacote localizado. Verificando dependências.",15);
            }
            var system = Path.Combine(Dest, "sistema");
            var reusing = File.Exists(existingServer);
            var dependencySystem = reusing ? system : Path.Combine(Source, "sistema");
            var localNode = Path.Combine(reusing ? Dest : Source, "runtime", "node.exe");
            // Earlier installations can continue using their existing Node.js.
            var node = File.Exists(localNode) ? localNode : "node.exe";
            if (!File.Exists(Path.Combine(dependencySystem, "node_modules", "node-windows", "package.json")))
                throw new InvalidOperationException("As dependências da instalação existente não foram encontradas.");
            var check = await Run(node, "-e \"require('node:sqlite')\"", dependencySystem);
            if (check.Code != 0) throw new InvalidOperationException("O NEXFIS precisa de Node.js 22.13 ou superior.");
            Phase(2,"Localizando o diretório de dados e verificando se há um banco existente.");
            var wrapper = Path.Combine(system, "daemon", "nexfis.exe");
            var wrapperConfig = Path.ChangeExtension(wrapper, ".xml");
            // A previous removal unregisters the service but retains its
            // WinSW configuration, including the data path and Node executable.
            var registeredConfig = File.Exists(wrapper) && File.Exists(wrapperConfig) ? XDocument.Load(wrapperConfig) : null;
            var defaultData = Directory.Exists(DataPath("XML Validator")) ? DataPath("XML Validator") : DataPath("NEXFIS");
            var customData = Environment.GetEnvironmentVariable("XML_VALIDATOR_DATA_DIR");
            if (!string.IsNullOrWhiteSpace(customData) && registeredConfig == null)
                defaultData = Path.TrimEndingDirectorySeparator(Path.GetFullPath(customData, system));
            var data = ConfiguredData(registeredConfig, system, defaultData);
            var target = IsLegacyData(data) ? DataPath("NEXFIS") : data;
            var database = Path.Combine(Directory.Exists(data) ? data : target, "NEXFIS.db");
            Phase(3,"Verificando se a instalação precisa de uma cópia de segurança.");
            if (File.Exists(database))
            {
                var backupDirectory = Path.Combine(reusing ? Dest : Path.GetDirectoryName(DataPath("NEXFIS"))!,"backups","instalacao-" + Guid.NewGuid().ToString("N"));
                await BackupDatabase(database, node, Path.Combine(backupDirectory,"NEXFIS.db"), dependencySystem);
            }
            else Log("Nenhum banco SQLite existente para copiar.");
            Phase(4,"Preparando os dados e os arquivos do NEXFIS.");
            if (!reusing) await Task.Run(CopyNewInstallation);
            var migrated = MoveLegacyData(data, target);
            try
            {
                if (registeredConfig != null && IsLegacyData(data)) SaveDataConfig(wrapperConfig, registeredConfig, target);
            }
            catch
            {
                if (migrated) Directory.Move(target, data);
                throw;
            }
            Phase(5,"Registrando o serviço e verificando o portal em localhost:4100.");
            if (!reusing) node = Path.Combine(Dest,"runtime","node.exe");
            var install = registeredConfig != null
                ? await Run(wrapper, "install", Path.GetDirectoryName(wrapper)!)
                : await Run(node, @"windows-service\install.js", system, target);
            if (migrated && install.Code == 0) RemoveEmptyLegacyRoot();
            Log(install.Output);
            if (install.Code != 0) throw new InvalidOperationException("Falha ao registrar o serviço do Windows.");
            string? service=null;
            for(int i=0;i<45 && service==null;i++) { service=await Service(); if(service==null) await Task.Delay(1000); }
            if(service==null) throw new InvalidOperationException("Serviço não registrado.");
            var config = await Run("sc.exe", $"config \"{service}\" start= auto", Dest);
            Log(config.Output);
            if (config.Code != 0) throw new InvalidOperationException("Falha ao configurar a inicialização automática.");
            Set("Verificando servidor...",95);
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
            Phase(6,"Aplicando a proteção do sistema.");
            var hardened = await Harden(service, target);
            Set("NEXFIS instalado e funcionando!",100,"Abra http://localhost:4100 e crie o administrador no primeiro acesso." + (hardened ? "" : ProtectionWarning));
        }
        catch(Exception ex) { Log(ex.ToString()); RenderComplete(ex.Message + "  Diagnóstico: " + LogPath, false); }
        finally { start.IsEnabled=true; CleanPackage(); }
    }
}
