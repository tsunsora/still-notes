using Microsoft.UI.Xaml;

namespace StillNotesSetup;

public partial class App : Application
{
    private SetupWindow? window;

    public App() => InitializeComponent();

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        window = new SetupWindow();
        window.Activate();
    }
}
