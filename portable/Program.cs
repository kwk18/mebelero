using System;
using System.IO;
using System.Runtime.InteropServices;
using Mebelero;
using PdfSharp.Fonts;

if (args.Length != 2 || !int.TryParse(args[1], out int port) || port < 1 || port > 65535) {
    Console.Error.WriteLine("Usage: Mebelero <project-directory> <port>");
    return 2;
}
if (OperatingSystem.IsMacOS()) {
    NativeLibrary.SetDllImportResolver(typeof(Shop).Assembly, (name, assembly, path) =>
        name == "winsqlite3" ? NativeLibrary.Load("/usr/lib/libsqlite3.dylib") : IntPtr.Zero);
}
GlobalFontSettings.FontResolver = new SystemFontResolver();
Shop.Run(Path.GetFullPath(args[0]), port);
return 0;
