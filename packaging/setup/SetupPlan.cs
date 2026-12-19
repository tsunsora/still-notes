using System.Diagnostics;
using Microsoft.Win32;

namespace StillNotesSetup;

internal enum Operation { Install, Update, Repair }

internal sealed record Registration(string? Version, string? Directory, string? Location,
    string? Binary, string? Uninstall)
{
    // Match the per-user installation checked by src-tauri/src/installation.rs.
    internal static Registration? Read()
    {
        using var user = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry64);
        using var app = user.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Still Notes");
        if (app == null) return null; // A normal uninstall can leave the last folder behind.
        using var product = user.OpenSubKey(@"Software\Still Notes\Still Notes");
        return new(app.GetValue("DisplayVersion") as string, product?.GetValue("") as string,
            app.GetValue("InstallLocation") as string, app.GetValue("MainBinaryName") as string,
            app.GetValue("UninstallString") as string);
    }
}

internal sealed record SetupPlan(Version Target, Version? Installed, string Folder)
{
    internal const string Binary = "Still Notes.exe";
    internal Operation Action => Installed == null ? Operation.Install :
        Installed == Target ? Operation.Repair : Operation.Update;
    internal static readonly string DefaultFolder = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Still Notes");
    internal static bool Desktop => File.Exists(Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Still Notes.lnk"));

    internal static SetupPlan Detect() => Create(
        Version.Parse(typeof(SetupPlan).Assembly.GetName().Version!.ToString(3)), Registration.Read());

    internal static SetupPlan Create(Version target, Registration? app)
    {
        if (app == null) return new(target, null, DefaultFolder);
        var folder = ValidateFolder(app.Directory ?? "");
        if (!Version.TryParse(app.Version, out var installed) || installed.Build < 0 ||
            app.Binary != Binary || !SamePath(folder, app.Location) ||
            !SamePath(Path.Combine(folder, "uninstall.exe"), app.Uninstall))
            throw new InvalidOperationException("Windows has conflicting installation details. Check Still Notes in Installed apps.");
        if (installed > target)
            throw new InvalidOperationException($"Still Notes {installed} is newer. Use the latest installer.");
        return new(target, installed, folder);
    }

    private static bool SamePath(string path, string? registered) =>
        string.Equals(path, registered?.Trim('"'), StringComparison.OrdinalIgnoreCase);

    internal static string ValidateFolder(string value)
    {
        string path = value.TrimStart();
        if (!Path.IsPathFullyQualified(path) || !char.IsAsciiLetter(path[0]) || path[1] != ':' ||
            path[2..].IndexOfAny(['"', '<', '>', '|', '?', '*', ':']) >= 0 || path.Any(char.IsControl))
            throw new ArgumentException("Choose a full path on a local drive.");
        if (path.Split('\\', '/').Any(part => part.EndsWith(' ') || part.EndsWith('.')))
            throw new ArgumentException("Folder names cannot end with a period or space.");
        path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        if (path.Length <= 3 || File.Exists(path) || new DriveInfo(path).DriveType == DriveType.Network)
            throw new ArgumentException("Choose a folder inside a local drive.");
        if (Path.Combine(path, Binary).Length >= 260)
            throw new ArgumentException("Choose a shorter folder path.");
        return path;
    }

    internal void CheckDestination(string path)
    {
        if (Action != Operation.Install && !SamePath(Folder, path))
            throw new IOException("Update or repair Still Notes in its current folder.");
        if (new DirectoryInfo(path).LinkTarget != null ||
            new FileInfo(Path.Combine(path, Binary)).LinkTarget != null ||
            new FileInfo(Path.Combine(path, "uninstall.exe")).LinkTarget != null)
            throw new IOException("Choose a location without linked folders or files.");
        if (Action == Operation.Install && Directory.Exists(path) && Directory.EnumerateFileSystemEntries(path).Any())
            throw new IOException("This folder is in use. Choose an empty folder or create one for Still Notes.");
    }

    internal void CheckReady(string path)
    {
        if (Detect() != this)
            throw new InvalidOperationException("The installed version changed. Reopen setup to check again.");
        CheckDestination(path);
        // NSIS can force a running app to exit in silent mode. Let the user save first.
        foreach (var process in Process.GetProcessesByName("Still Notes"))
        {
            using (process)
                if (!process.HasExited)
                    throw new IOException("Save your notes and close Still Notes, then try again.");
        }
    }
}
