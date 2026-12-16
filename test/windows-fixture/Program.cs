using System.IO;
using System.Reflection;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;
using System.Windows.Media;

internal static class Program
{
    private sealed record Result(string Journey, string Expected, string Actual)
    {
        public bool Passed => Expected == Actual;
    }

    private static IEnumerable<DependencyObject> Children(DependencyObject root)
    {
        for (int i = 0; i < VisualTreeHelper.GetChildrenCount(root); i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            yield return child;
            foreach (var descendant in Children(child)) yield return descendant;
        }
    }

    private static T Control<T>(Window window, string id) where T : UIElement
    {
        return Children((UIElement)window.Content).OfType<T>().Single(element =>
            AutomationProperties.GetAutomationId(element) == id);
    }

    private static void Click(Window window, string id)
    {
        var button = Control<Button>(window, id);
        button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent, button));
    }

    private static void SetText(Window window, string value)
    {
        var field = Control<TextBox>(window, "displayName");
        var peer = new TextBoxAutomationPeer(field);
        var provider = (IValueProvider)peer.GetPattern(PatternInterface.Value);
        provider.SetValue(value);
    }

    private static string Save(Window window)
    {
        Click(window, "settings");
        SetText(window, "Team QA");
        Click(window, "save");
        return Control<TextBlock>(window, "currentName").Text;
    }

    private static string Cancel(Window window)
    {
        Click(window, "settings");
        SetText(window, "Uncommitted");
        Click(window, "cancel");
        return Control<TextBlock>(window, "currentName").Text;
    }

    private static string About(Window window)
    {
        Click(window, "about");
        var version = Control<TextBlock>(window, "version").Text;
        Click(window, "back");
        Control<Button>(window, "settings");
        return version;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 2) return 2;
        try
        {
            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            var type = Assembly.LoadFrom(Path.GetFullPath(args[0])).GetType("StudioSettings.SettingsWindow", true)!;
            Result Run(string journey, string expected, Func<Window, string> run)
            {
                var window = (Window)Activator.CreateInstance(type)!;
                try { return new Result(journey, expected, run(window)); }
                finally { window.Close(); }
            }
            var results = new[] { Run("Save display name", "Team QA", Save),
                Run("Cancel changes", "Original", Cancel), Run("About and back", "1.0", About) };
            File.WriteAllText(args[1], JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));
            app.Shutdown();
            return results.All(result => result.Passed) ? 0 : 1;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.GetBaseException().Message);
            return 2;
        }
    }
}
