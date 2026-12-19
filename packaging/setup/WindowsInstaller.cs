using System.Diagnostics;
using System.IO.Pipes;
using System.Reflection;
using System.Security.Cryptography;

namespace StillNotesSetup;

internal static class WindowsInstaller
{
    private static string Metadata(string key) => typeof(WindowsInstaller).Assembly
        .GetCustomAttributes<AssemblyMetadataAttribute>().Single(attribute => attribute.Key == key).Value!;

    internal static void Verify(Stream file, string expected)
    {
        if (Convert.ToHexString(SHA256.HashData(file)) != expected)
            throw new InvalidDataException("The setup files do not match this release. Download Still Notes again.");
    }

    // NSIS requires /D last and unquoted, including when the path contains spaces.
    internal static string Arguments(Operation action, string pipe, string path) =>
        "/S /NS " + (action == Operation.Install ? "" : "/UPDATE ") +
        $"/GATE={pipe} /D={SetupPlan.ValidateFolder(path)}";

    internal static async Task RunAsync(string installer, Operation action, string path, bool desktop,
        Action beforeCommit, CancellationToken cancellation)
    {
        string name = $"StillNotes-{Guid.NewGuid():N}";
        using var gate = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Message,
            PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
        cancellation.ThrowIfCancellationRequested();
        using var process = Process.Start(new ProcessStartInfo(installer, Arguments(action, name, path))
        {
            UseShellExecute = false,
            WorkingDirectory = Path.GetDirectoryName(installer)!
        }) ?? throw new IOException("Windows could not start the installer.");
        var exit = process.WaitForExitAsync();
        var ready = gate.WaitForConnectionAsync();
        if (await Task.WhenAny(ready, exit) == exit)
            throw new IOException($"Setup stopped before copying files (code {process.ExitCode}). Check the folder and WebView2 runtime.");
        await ready;
        // NSIS waits here after WebView2 setup, before migration or file replacement.
        // Never terminate a running installer once it has committed to writing files.
        var request = new byte[4];
        await gate.ReadExactlyAsync(request);
        int choice = 0;
        try
        {
            if (BitConverter.ToInt32(request) != 1) throw new IOException("Unexpected setup request.");
            cancellation.ThrowIfCancellationRequested();
            beforeCommit();
            choice = desktop ? 1 : 2;
        }
        finally
        {
            await gate.WriteAsync(BitConverter.GetBytes(choice));
            await exit;
        }
        if (process.ExitCode != 0)
            throw new IOException($"Setup stopped (code {process.ExitCode}). Check that the folder is writable and Still Notes is closed.");
    }

    internal static async Task ApplyAsync(SetupPlan plan, string path, bool desktop,
        Action<string, int> progress, CancellationToken cancellation)
    {
        using var mutex = new Mutex(false, @"Local\StillNotes.Setup", out bool first);
        if (!first) throw new IOException("Another Still Notes setup is already running.");
        string installer = Path.Combine(AppContext.BaseDirectory, "StillNotes-NSIS.exe");
        using var file = File.OpenRead(installer);
        await Task.Run(() =>
        {
            Verify(file, Metadata("InstallerHash"));
            plan.CheckReady(path);
        }, cancellation);
        progress("Preparing Windows…", 20);
        await RunAsync(installer, plan.Action, path, desktop, () =>
        {
            plan.CheckReady(path);
            progress(plan.Action switch
            {
                Operation.Install => "Installing Still Notes…",
                Operation.Update => "Updating Still Notes…",
                _ => "Repairing Still Notes…"
            }, 50);
        }, cancellation);
        progress("Checking installed files…", 90);
        await Task.Run(() =>
        {
            if (SetupPlan.Detect() != new SetupPlan(plan.Target, plan.Target, path) ||
                !File.Exists(Path.Combine(path, "uninstall.exe")))
                throw new IOException("Windows did not register this installation. Reopen setup to repair Still Notes.");
            using var installed = File.OpenRead(Path.Combine(path, SetupPlan.Binary));
            Verify(installed, Metadata("AppHash"));
        });
    }
}
