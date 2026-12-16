using System;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;

namespace StudioSettings;

public sealed class SettingsWindow : Window
{
    private string savedName = "Original";
    private readonly StackPanel panel = new() { Margin = new Thickness(24) };

    public SettingsWindow()
    {
        Title = "Studio settings";
        Width = 420;
        Height = 280;
        AutomationProperties.SetAutomationId(this, "window");
        Content = panel;
        Home();
    }

    private T Add<T>(string id, T element) where T : FrameworkElement
    {
        AutomationProperties.SetAutomationId(element, id);
        element.Margin = new Thickness(0, 4, 0, 4);
        panel.Children.Add(element);
        return element;
    }

    private void Button(string id, string text, Action onClick)
    {
        var button = Add(id, new Button { Content = text, Height = 32 });
        button.Click += (_, _) => onClick();
    }

    private void Home()
    {
        panel.Children.Clear();
        Add("currentName", new TextBlock { Text = savedName });
        Button("settings", "Settings", Edit);
        Button("about", "About", About);
    }

    private void Edit()
    {
        panel.Children.Clear();
        var field = Add("displayName", new TextBox { Text = savedName });
        AutomationProperties.SetName(field, "Display name");
        Button("save", "Save", () =>
        {
#if !SIMULATE_LOST_WRITE
            savedName = field.Text;
#endif
            Home();
        });
        Button("cancel", "Cancel", Home);
    }

    private void About()
    {
        panel.Children.Clear();
        Add("version", new TextBlock { Text = "1.0" });
        Button("back", "Back", Home);
    }
}

public static class Program
{
    [STAThread]
    public static void Main() => new Application().Run(new SettingsWindow());
}

