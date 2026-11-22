using System;
using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Win32;
namespace NexfisUpdater;
public static class Program {
 [STAThread] public static void Main() { new Application().Run(new UpdaterWindow()); }
}
public sealed class UpdaterWindow : Window {
 static Brush C(byte r,byte g,byte b)=>new SolidColorBrush(Color.FromRgb(r,g,b));
 static readonly Brush Orange=C(255,117,0);
 readonly string root=AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
 string? selected;
 bool busy,light;
 readonly Border frame=new(),panel=new();
 readonly Grid top=new();
 readonly TextBlock title=new(),subtitle=new(),version=new(),filename=new(),preview=new(),status=new();
 readonly TextBox logs=new();
 readonly ProgressBar progress=new();
 readonly Button pick=new(),check=new(),apply=new(),theme=new(),search=new(),download=new();
 readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromMilliseconds(500)};
 public UpdaterWindow(){
  Title="NEXFIS Updater";Width=620;Height=660;MinWidth=560;MinHeight=580;WindowStartupLocation=WindowStartupLocation.CenterScreen;
  WindowStyle=WindowStyle.None;ResizeMode=ResizeMode.CanResize;FontFamily=new FontFamily("Segoe UI");
  frame.BorderThickness=new Thickness(1);frame.CornerRadius=new CornerRadius(14);Content=frame;
  var grid=new Grid();frame.Child=grid;grid.RowDefinitions.Add(new RowDefinition{Height=new GridLength(56)});grid.RowDefinitions.Add(new RowDefinition());
  top.ColumnDefinitions.Add(new ColumnDefinition());top.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(48)});top.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(48)});
  top.MouseLeftButtonDown+=(_,e)=>{if(e.ChangedButton==MouseButton.Left)DragMove();};
  var brand=new TextBlock{Text="▣  NEXFIS  /  UPDATER",FontSize=15,FontWeight=FontWeights.Bold,Margin=new Thickness(20,16,0,0),Foreground=Orange};top.Children.Add(brand);
  theme.Content="☀";theme.FontSize=18;theme.BorderThickness=new Thickness(0);theme.Click+=(_,_)=>{light=!light;Paint();};Grid.SetColumn(theme,1);top.Children.Add(theme);
  var close=new Button{Content="✕",FontSize=18,BorderThickness=new Thickness(0)};close.Click+=(_,_)=>{if(!busy)Close();};Grid.SetColumn(close,2);top.Children.Add(close);
  grid.Children.Add(top);
  var scroll=new ScrollViewer{VerticalScrollBarVisibility=ScrollBarVisibility.Auto};Grid.SetRow(scroll,1);grid.Children.Add(scroll);
  var body=new StackPanel{Margin=new Thickness(36,25,36,28)};scroll.Content=body;
  body.Children.Add(new Border{Width=64,Height=64,Background=Orange,CornerRadius=new CornerRadius(14),HorizontalAlignment=HorizontalAlignment.Left,Child=new TextBlock{Text="N",FontSize=44,FontWeight=FontWeights.Black,Foreground=Brushes.Black,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center}});
  title.Text="Atualize com segurança";title.FontSize=26;title.FontWeight=FontWeights.Bold;title.Margin=new Thickness(0,17,0,9);body.Children.Add(title);
  subtitle.Text="Selecione um pacote .nexpkg assinado. A assinatura e os arquivos serão conferidos antes de qualquer alteração.";subtitle.TextWrapping=TextWrapping.Wrap;subtitle.FontSize=14;subtitle.Margin=new Thickness(0,0,0,17);body.Children.Add(subtitle);
  panel.Padding=new Thickness(17);panel.CornerRadius=new CornerRadius(12);panel.BorderThickness=new Thickness(1);body.Children.Add(panel);
  var info=new StackPanel();panel.Child=info;
  version.FontWeight=FontWeights.SemiBold;version.FontSize=14;info.Children.Add(version);
  filename.Text="Nenhum pacote selecionado";filename.TextWrapping=TextWrapping.Wrap;filename.Margin=new Thickness(0,8,0,0);info.Children.Add(filename);
  preview.TextWrapping=TextWrapping.Wrap;preview.Margin=new Thickness(0,8,0,0);info.Children.Add(preview);
  var online=new Grid{Margin=new Thickness(0,18,0,0)};online.ColumnDefinitions.Add(new ColumnDefinition());online.ColumnDefinitions.Add(new ColumnDefinition());body.Children.Add(online);
  Setup(search,"↻  Buscar atualizações",C(49,63,79));Setup(download,"↓  Baixar atualização",Orange);
  search.Margin=new Thickness(0,0,7,0);download.Margin=new Thickness(7,0,0,0);
  online.Children.Add(search);Grid.SetColumn(download,1);online.Children.Add(download);
  download.IsEnabled=false;
  search.Click+=async(_,_)=>await Online(false);
  download.Click+=async(_,_)=>await Online(true);
  var actions=new Grid{Margin=new Thickness(0,19,0,0)};for(int i=0;i<3;i++)actions.ColumnDefinitions.Add(new ColumnDefinition());body.Children.Add(actions);
  Setup(pick,"Selecionar pacote",C(49,63,79));Setup(check,"Verificar",C(49,63,79));Setup(apply,"Aplicar atualização",Orange);
  pick.Margin=new Thickness(0,0,6,0);check.Margin=new Thickness(6,0,6,0);apply.Margin=new Thickness(6,0,0,0);
  Grid.SetColumn(check,1);Grid.SetColumn(apply,2);actions.Children.Add(pick);actions.Children.Add(check);actions.Children.Add(apply);
  pick.Click+=(_,_)=>Choose();check.Click+=async(_,_)=>await Run(false);apply.Click+=async(_,_)=>await Run(true);
  check.IsEnabled=false;apply.IsEnabled=false;
  progress.Height=10;progress.Minimum=0;progress.Maximum=100;progress.Foreground=Orange;progress.Margin=new Thickness(0,26,0,12);body.Children.Add(progress);
  status.Text="Aguardando pacote";status.FontWeight=FontWeights.SemiBold;status.TextWrapping=TextWrapping.Wrap;body.Children.Add(status);
  var details=new Expander{Header="Ver detalhes",Margin=new Thickness(0,20,0,0)};
  details.Expanded+=(_,_)=>details.Header="Ocultar detalhes";details.Collapsed+=(_,_)=>details.Header="Ver detalhes";
  logs.IsReadOnly=true;logs.TextWrapping=TextWrapping.Wrap;logs.VerticalScrollBarVisibility=ScrollBarVisibility.Auto;logs.Height=150;logs.Padding=new Thickness(12);details.Content=logs;body.Children.Add(details);
  timer.Tick+=(_,_)=>ReadStatus();
  try{using var d=JsonDocument.Parse(File.ReadAllText(Path.Combine(root,"sistema","package.json")));version.Text="Versão instalada: "+d.RootElement.GetProperty("version").GetString();}
  catch{version.Text="Versão instalada: não identificada";}
  Paint();
 }
 void Setup(Button b,string text,Brush bg){
  b.Content=text;b.Background=bg;b.Foreground=Brushes.White;b.Height=46;b.FontSize=12;b.FontWeight=FontWeights.SemiBold;b.Cursor=Cursors.Hand;b.BorderThickness=new Thickness(0);
  var border=new FrameworkElementFactory(typeof(Border));border.SetValue(Border.BackgroundProperty,new TemplateBindingExtension(Control.BackgroundProperty));border.SetValue(Border.CornerRadiusProperty,new CornerRadius(9));
  var cp=new FrameworkElementFactory(typeof(ContentPresenter));cp.SetValue(ContentPresenter.HorizontalAlignmentProperty,HorizontalAlignment.Center);cp.SetValue(ContentPresenter.VerticalAlignmentProperty,VerticalAlignment.Center);border.AppendChild(cp);
  b.Template=new ControlTemplate(typeof(Button)){VisualTree=border};
 }
 void Paint(){
  Brush fg=light?C(28,39,52):Brushes.White;frame.Background=light?C(248,250,253):C(12,16,23);frame.BorderBrush=light?C(185,195,210):C(69,82,99);
  top.Background=light?C(231,237,244):C(22,28,37);panel.Background=light?Brushes.White:C(23,30,40);panel.BorderBrush=light?C(201,211,223):C(67,82,100);
  foreach(var t in new[]{title,subtitle,version,filename,preview,status})t.Foreground=fg;
  logs.Background=light?C(233,239,246):C(17,22,31);logs.Foreground=fg;theme.Foreground=fg;theme.Background=Brushes.Transparent;theme.Content=light?"☾":"☀";
 }
 async Task Online(bool downloading){
  if(busy)return;busy=true;search.IsEnabled=false;download.IsEnabled=false;pick.IsEnabled=false;
  status.Text=downloading?"Baixando pacote assinado":"Consultando versões no GitHub";progress.Value=10;
  try{
   var script=Path.Combine(root,"updater","updater.js");if(!File.Exists(script))throw new FileNotFoundException("Núcleo do Updater ausente",script);
   var psi=new ProcessStartInfo("node.exe"){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,WorkingDirectory=root};
   psi.ArgumentList.Add(script);psi.ArgumentList.Add(downloading?"--baixar":"--buscar");
   using var proc=Process.Start(psi)??throw new Exception("Não foi possível iniciar Node.js");
   var stdout=proc.StandardOutput.ReadToEndAsync();var stderr=proc.StandardError.ReadToEndAsync();
   await proc.WaitForExitAsync();var output=await stdout;var errors=await stderr;
   if(proc.ExitCode!=0)throw new Exception(errors.Trim());
   using var doc=JsonDocument.Parse(output);var data=doc.RootElement;
   if(downloading){
    selected=data.GetProperty("file").GetString();filename.Text=Path.GetFileName(selected);
    preview.Text="Pacote assinado baixado: "+data.GetProperty("from").GetString()+" → "+data.GetProperty("to").GetString();
    check.IsEnabled=true;apply.IsEnabled=true;progress.Value=100;status.Text="Download verificado. Pronto para aplicar.";
   }else{
    var available=data.GetProperty("available").GetBoolean();
    preview.Text="Versão atual: "+data.GetProperty("current").GetString()+" | GitHub: "+data.GetProperty("target").GetString();
    status.Text=available?"Atualização disponível! Clique em Baixar atualização.":"Você já está na versão mais recente.";
    download.IsEnabled=available;progress.Value=100;
   }
  }catch(Exception ex){status.Text="Não foi possível consultar ou baixar a atualização";logs.Text=ex.Message;}
  finally{busy=false;search.IsEnabled=true;pick.IsEnabled=true;}
 }
 void Choose(){
  var picker=new OpenFileDialog{Title="Selecionar atualização NEXFIS",Filter="Pacotes NEXFIS (*.nexpkg)|*.nexpkg",CheckFileExists=true};
  if(picker.ShowDialog(this)!=true)return;
  selected=picker.FileName;filename.Text=Path.GetFileName(selected);preview.Text="";check.IsEnabled=true;apply.IsEnabled=false;status.Text="Pacote selecionado. Clique em Verificar.";progress.Value=0;
 }
 void ReadStatus(){
  try{
   var file=Path.Combine(root,"updater","status.json");if(!File.Exists(file))return;
   using var d=JsonDocument.Parse(File.ReadAllText(file));var stage=d.RootElement.GetProperty("stage").GetString()??"";
   status.Text=d.RootElement.GetProperty("message").GetString()??stage;
   progress.Value=stage switch{"stop"=>18,"backup"=>35,"apply"=>58,"start"=>80,"success"=>100,"rollback"=>70,"rolled_back"=>100,"critical"=>100,_=>progress.Value};
  }catch(IOException){}catch(JsonException){}
 }
 async Task Run(bool install){
  if(busy||selected==null)return;
  if(install&&MessageBox.Show(this,"O serviço NEXFIS será interrompido durante a atualização. Faça um backup dos dados antes de continuar. Aplicar pacote verificado?","Confirmar atualização",MessageBoxButton.YesNo,MessageBoxImage.Warning)!=MessageBoxResult.Yes)return;
  busy=true;pick.IsEnabled=false;check.IsEnabled=false;apply.IsEnabled=false;
  status.Text=install?"Iniciando atualização":"Verificando assinatura e hashes";progress.Value=5;
  if(install)timer.Start();
  try{
   var script=Path.Combine(root,"updater","updater.js");if(!File.Exists(script))throw new FileNotFoundException("Núcleo do atualizador ausente",script);
   var psi=new ProcessStartInfo("node.exe"){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden,RedirectStandardOutput=true,RedirectStandardError=true,WorkingDirectory=root};
   psi.ArgumentList.Add(script);psi.ArgumentList.Add(selected);psi.ArgumentList.Add(install?"--aplicar":"--verificar");
   using var proc=new Process{StartInfo=psi};proc.Start();
   var stdout=proc.StandardOutput.ReadToEndAsync();var stderr=proc.StandardError.ReadToEndAsync();await proc.WaitForExitAsync();
   var result=await stdout;var err=await stderr;logs.Text=result+(string.IsNullOrWhiteSpace(err)?"":"\n"+err);
   if(proc.ExitCode!=0){status.Text="Operação não concluída — consulte os detalhes";progress.Value=0;}
   else if(!install){
    using var d=JsonDocument.Parse(result);var m=d.RootElement;
    preview.Text="Versão "+m.GetProperty("from").GetString()+" → "+m.GetProperty("to").GetString()+" | "+m.GetProperty("files").GetArrayLength()+" arquivo(s) alterado(s)";
    if(m.TryGetProperty("notes",out var n))preview.Text+="\n"+n.GetString();
    apply.IsEnabled=true;progress.Value=100;status.Text="Pacote assinado e verificado. Pronto para aplicar.";
   }else{ReadStatus();progress.Value=100;status.Text="Atualização concluída. Confira o portal NEXFIS.";}
  }catch(Exception e){status.Text="Não foi possível executar o atualizador";logs.Text=e.Message+"\nVerifique Node.js, dependências e chave pública.";}
  finally{timer.Stop();busy=false;pick.IsEnabled=true;check.IsEnabled=selected!=null;}
 }
}