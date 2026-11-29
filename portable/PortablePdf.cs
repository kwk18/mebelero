using System;
using System.IO;
using System.Collections.Generic;
using PdfSharp.Drawing;
using PdfSharp.Fonts;
using PdfSharp.Pdf;

namespace Mebelero;

internal sealed class SystemFontResolver : IFontResolver {
    public FontResolverInfo ResolveTypeface(string family, bool bold, bool italic) => new("Arial");
    public byte[] GetFont(string faceName) {
        string[] paths = OperatingSystem.IsMacOS()
            ? ["/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf", "/System/Library/Fonts/Supplemental/Verdana.ttf"]
            : [Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), "arial.ttf")];
        foreach (string path in paths) if (File.Exists(path)) return File.ReadAllBytes(path);
        throw new FileNotFoundException("A system TrueType font with Cyrillic support is required (Arial or Verdana).");
    }
}

internal static class PortablePdf {
    internal static byte[] Render(List<string> lines) {
        using var pdf = new PdfDocument();
        var font = new XFont("Arial", 12);
        XGraphics graphics = null;
        int y = 0;
        try {
            foreach (string line in lines) {
                int start = 0;
                do {
                    if (graphics == null || y > 800) {
                        graphics?.Dispose();
                        var page = pdf.AddPage();
                        page.Size = PdfSharp.PageSize.A4;
                        graphics = XGraphics.FromPdfPage(page);
                        y = 44;
                    }
                    int count = Math.Min(80, line.Length - start);
                    while (count > 1 && graphics.MeasureString(line.Substring(start, count), font).Width > 515) count--;
                    if (count > 0) graphics.DrawString(line.Substring(start, count), font, XBrushes.Black, 40, y);
                    start += count;
                    y += 18;
                } while (start < line.Length);
            }
        } finally { graphics?.Dispose(); }
        using var buffer = new MemoryStream();
        pdf.Save(buffer, false);
        return buffer.ToArray();
    }
}
