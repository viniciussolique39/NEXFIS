Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::new(64,64)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)
$rect = [System.Drawing.Rectangle]::new(2,2,60,60)
$path = [System.Drawing.Drawing2D.GraphicsPath]::new()
$r=14
$path.AddArc($rect.X,$rect.Y,$r*2,$r*2,180,90)
$path.AddArc($rect.Right-$r*2,$rect.Y,$r*2,$r*2,270,90)
$path.AddArc($rect.Right-$r*2,$rect.Bottom-$r*2,$r*2,$r*2,0,90)
$path.AddArc($rect.X,$rect.Bottom-$r*2,$r*2,$r*2,90,90)
$path.CloseFigure()
$g.FillPath([System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255,136,0)),$path)
$font=[System.Drawing.Font]::new("Arial",42,[System.Drawing.FontStyle]::Bold,[System.Drawing.GraphicsUnit]::Pixel)
$fmt=[System.Drawing.StringFormat]::new()
$fmt.Alignment=[System.Drawing.StringAlignment]::Center
$fmt.LineAlignment=[System.Drawing.StringAlignment]::Center
$g.DrawString("N",$font,[System.Drawing.Brushes]::Black,[System.Drawing.RectangleF]::new(0,-2,64,64),$fmt)
$g.Dispose()
$hIcon=$bmp.GetHicon()
$icon=[System.Drawing.Icon]::FromHandle($hIcon)
$target=Join-Path $PSScriptRoot 'nexfis.ico'
$fs=[System.IO.File]::Create($target)
try {$icon.Save($fs)} finally {$fs.Dispose();$icon.Dispose();$bmp.Dispose()}
Write-Host "Icon generated: $target"
