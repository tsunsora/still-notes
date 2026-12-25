using System.Security.Cryptography;
using StillNotesSetup;

int checks = 0;
void Check(bool condition, string name)
{
    if (!condition) throw new Exception(name);
    checks++;
}

void Reject<T>(Action test) where T : Exception
{
    try { test(); }
    catch (T) { checks++; return; }
    throw new Exception($"Expected {typeof(T).Name}");
}

Version target = new(2, 4, 0);
string folder = @"C:\My Apps\Still Notes";
Registration installed = new("2.3.1", folder, $"\"{folder}\"", SetupPlan.Binary, $"\"{folder}\\uninstall.exe\"");
var fresh = SetupPlan.Create(target, null);
var upgrade = SetupPlan.Create(target, installed);
Check(fresh.Action == Operation.Install && fresh.Folder == SetupPlan.DefaultFolder, "Fresh install");
Check(upgrade.Action == Operation.Update && upgrade.Folder == folder, "Keep folder on update");
Check(SetupPlan.Create(new Version(26, 12, 1), installed with { Version = "2.10.0" }).Action == Operation.Update, "Upgrade to calendar versions");
Check(SetupPlan.Create(new Version(27, 1, 1), installed with { Version = "26.12.10" }).Action == Operation.Update, "Upgrade across years");
Check(SetupPlan.Create(target, installed with { Version = "2.4.0" }).Action == Operation.Repair, "Repair");
Reject<InvalidOperationException>(() => SetupPlan.Create(target, installed with { Version = "2.5.0" }));
Reject<InvalidOperationException>(() => SetupPlan.Create(target, installed with { Version = "broken" }));
Reject<InvalidOperationException>(() => SetupPlan.Create(target, installed with { Location = @"C:\Cache" }));
Reject<InvalidOperationException>(() => SetupPlan.Create(target, installed with { Uninstall = @"C:\Other\uninstall.exe" }));
Reject<InvalidOperationException>(() => SetupPlan.Create(target, installed with { Binary = "Other.exe" }));
Reject<IOException>(() => upgrade.CheckDestination(@"C:\Other"));
Reject<IOException>(() => fresh.CheckDestination(AppContext.BaseDirectory));
foreach (string invalid in new[] { "", "relative", @"C:\", @"C:\Bad.\Name", @"C:\Bad \Name", @"C:\Bad ",
    @"C:\Bad\..\Name", @"C:\Bad?Name", @"C:\Still:Notes", @"\\server\share", "C:\\Folder\" /R", @"C:\" + new string('a', 250) })
    Reject<ArgumentException>(() => SetupPlan.ValidateFolder(invalid));

Check(WindowsInstaller.Arguments(Operation.Install, "test", folder) == $"/S /NS /GATE=test /D={folder}", "Unquoted /D must be last");
Check(WindowsInstaller.Arguments(Operation.Update, "test", folder).Contains(" /UPDATE "), "Silent update");
Check(WindowsInstaller.Arguments(Operation.Repair, "test", folder).Contains(" /UPDATE "), "In-place repair");
byte[] bytes = [10, 20, 30];
string hash = Convert.ToHexString(SHA256.HashData(bytes));
WindowsInstaller.Verify(new MemoryStream(bytes), hash);
Reject<InvalidDataException>(() => WindowsInstaller.Verify(new MemoryStream([10, 20, 31]), hash));

// The NSIS harness only writes into a temporary directory. It deliberately
// omits real registry writes, the Electron uninstaller and application launch.
if (args.Length == 1)
{
    string root = args[0], exe = Path.Combine(root, "check.exe");
    string path = Path.Combine(root, "Test folder with spaces");
    string start = Path.Combine(root, "Programs", "Still Notes.lnk");
    string desktop = Path.Combine(root, "Desktop", "Still Notes.lnk");
    bool committed = false;
    Task Run(Operation action, bool shortcut, Action? commit = null) =>
        WindowsInstaller.RunAsync(exe, action, path, shortcut, commit ?? (() => committed = true), CancellationToken.None);

    try
    {
        await Run(Operation.Install, true, () => throw new OperationCanceledException());
        throw new Exception("Cancellation was ignored.");
    }
    catch (OperationCanceledException) { }
    Check(!Directory.Exists(path) && !File.Exists(start) && !File.Exists(desktop), "Canceled before changes");
    await Run(Operation.Install, false);
    Check(committed && File.Exists(start) && !File.Exists(desktop), "Start menu only");
    await Run(Operation.Update, true);
    Check(File.Exists(desktop), "Opt in on update");
    await Run(Operation.Update, false);
    Check(!File.Exists(desktop), "Opt out on update");
    await Run(Operation.Repair, true);
    Check(File.Exists(start) && File.Exists(desktop), "Restore shortcuts on repair");
}
Console.WriteLine($"PASS — {checks} Windows setup checks.");
