# Electron's program carries its own icon, name and publisher. Windows shows
# them on the taskbar, in Task Manager and in Open with, so replace them.
param(
  [Parameter(Mandatory)][string]$Program,
  [Parameter(Mandatory)][string]$Icon,
  [Parameter(Mandatory)][string]$Version
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class Brand {
  const int ICON = 3, GROUP = 14, VERSION = 16;
  delegate bool NameFound(IntPtr module, IntPtr type, IntPtr name, IntPtr extra);
  delegate bool LanguageFound(IntPtr module, IntPtr type, IntPtr name, ushort language, IntPtr extra);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
  [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr module);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool EnumResourceNames(IntPtr module, IntPtr type, NameFound found, IntPtr extra);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name, LanguageFound found, IntPtr extra);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr BeginUpdateResource(string file, bool deleteExisting);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, int size);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool EndUpdateResource(IntPtr update, bool discard);

  class Entry { public int Type; public IntPtr Name; public ushort Language; }

  static void Check(bool ok) { if (!ok) throw new Win32Exception(); }

  static List<Entry> Existing(string file) {
    var list = new List<Entry>();
    // Read as data. Nothing in the file runs.
    IntPtr module = LoadLibraryEx(file, IntPtr.Zero, 0x22);
    Check(module != IntPtr.Zero);
    try {
      foreach (int type in new[] { ICON, GROUP, VERSION })
        Check(EnumResourceNames(module, (IntPtr)type, (m, t, name, x) => {
          // Text names live in the module, so keep a copy.
          IntPtr kept = (name.ToInt64() >> 16) == 0 ? name : Marshal.StringToHGlobalUni(Marshal.PtrToStringUni(name));
          return EnumResourceLanguages(m, t, name, (m2, t2, n2, language, x2) => {
            list.Add(new Entry { Type = type, Name = kept, Language = language });
            return true;
          }, IntPtr.Zero);
        }, IntPtr.Zero));
    } finally { FreeLibrary(module); }
    return list;
  }

  // A version block is a length, value length, type, name and aligned children.
  static byte[] Block(string key, byte[] value, int valueLength, bool text, params byte[][] children) {
    var stream = new MemoryStream();
    var writer = new BinaryWriter(stream);
    Action align = () => { while (stream.Position % 4 != 0) writer.Write((byte)0); };
    writer.Write((ushort)0);
    writer.Write((ushort)valueLength);
    writer.Write((ushort)(text ? 1 : 0));
    writer.Write(Encoding.Unicode.GetBytes(key + "\0"));
    align();
    writer.Write(value);
    foreach (var child in children) { align(); writer.Write(child); }
    var bytes = stream.ToArray();
    BitConverter.GetBytes((ushort)bytes.Length).CopyTo(bytes, 0);
    return bytes;
  }

  static byte[] VersionInfo(string version) {
    var number = new Version(version.Split('-')[0]);
    var stream = new MemoryStream();
    var writer = new BinaryWriter(stream);
    uint high = (uint)(number.Major << 16 | number.Minor), low = (uint)number.Build << 16;
    foreach (uint n in new uint[] { 0xFEEF04BD, 0x10000, high, low, high, low, 0x3F, 0, 0x40004, 1, 0, 0, 0 })
      writer.Write(n);
    var strings = new List<byte[]>();
    foreach (var pair in new[] {
      new[] { "CompanyName", "Script Orchard" },
      new[] { "FileDescription", "Script Orchard Desktop" },
      new[] { "FileVersion", version },
      new[] { "InternalName", "ScriptOrchard" },
      new[] { "LegalCopyright", "Licensed under AGPL-3.0-only" },
      new[] { "OriginalFilename", "ScriptOrchard.exe" },
      new[] { "ProductName", "Script Orchard Desktop" },
      new[] { "ProductVersion", version },
    })
      strings.Add(Block(pair[0], Encoding.Unicode.GetBytes(pair[1] + "\0"), pair[1].Length + 1, true));
    var none = new byte[0];
    return Block("VS_VERSION_INFO", stream.ToArray(), (int)stream.Length, false,
      Block("StringFileInfo", none, 0, true, Block("040904B0", none, 0, true, strings.ToArray())),
      Block("VarFileInfo", none, 0, true, Block("Translation", new byte[] { 9, 4, 0xB0, 4 }, 4, false)));
  }

  public static void Apply(string file, string iconFile, string version) {
    var existing = Existing(file);
    var icon = File.ReadAllBytes(iconFile);
    int count = BitConverter.ToUInt16(icon, 4);
    IntPtr update = BeginUpdateResource(file, false);
    Check(update != IntPtr.Zero);
    bool done = false;
    try {
      foreach (var entry in existing)
        if (entry.Type != GROUP)
          Check(UpdateResource(update, (IntPtr)entry.Type, entry.Name, entry.Language, null, 0));
      // Each group lists its images by number instead of by file position.
      var group = new MemoryStream();
      group.Write(icon, 0, 6);
      for (int i = 0; i < count; i++) {
        int at = 6 + 16 * i;
        var image = new byte[BitConverter.ToInt32(icon, at + 8)];
        Array.Copy(icon, BitConverter.ToInt32(icon, at + 12), image, 0, image.Length);
        Check(UpdateResource(update, (IntPtr)ICON, (IntPtr)(i + 1), 1033, image, image.Length));
        group.Write(icon, at, 12);
        group.Write(BitConverter.GetBytes((ushort)(i + 1)), 0, 2);
      }
      foreach (var entry in existing)
        if (entry.Type == GROUP)
          Check(UpdateResource(update, (IntPtr)GROUP, entry.Name, entry.Language, group.ToArray(), (int)group.Length));
      var info = VersionInfo(version);
      Check(UpdateResource(update, (IntPtr)VERSION, (IntPtr)1, 1033, info, info.Length));
      done = true;
    } finally {
      bool saved = EndUpdateResource(update, !done);
      if (done) Check(saved);
    }
  }
}
'@
$file = (Resolve-Path -LiteralPath $Program).ProviderPath
[Brand]::Apply($file, (Resolve-Path -LiteralPath $Icon).ProviderPath, $Version)
$info = [Diagnostics.FileVersionInfo]::GetVersionInfo($file)
if ($info.ProductName -ne 'Script Orchard Desktop' -or $info.ProductVersion -ne $Version) {
  throw 'The program still carries another name or version.'
}
