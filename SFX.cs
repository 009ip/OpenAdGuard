// SAB Setup launcher.
// Extracts the embedded payload.zip to a temp folder and runs Install.cmd.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

static class Program
{
    [STAThread]
    static void Main()
    {
        string dir = Path.Combine(
            Path.GetTempPath(),
            "SABSetup-" + Guid.NewGuid().ToString("N").Substring(0, 8));

        try
        {
            Directory.CreateDirectory(dir);

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream("payload.zip"))
            {
                if (s == null)
                    throw new InvalidOperationException("payload.zip is missing from the package.");

                using (ZipArchive zip = new ZipArchive(s, ZipArchiveMode.Read))
                    zip.ExtractToDirectory(dir);
            }

            string installer = Path.Combine(dir, "Install.cmd");
            if (!File.Exists(installer))
                throw new FileNotFoundException("Install.cmd is missing from the package.", installer);

            ProcessStartInfo psi = new ProcessStartInfo(installer);
            psi.UseShellExecute = true;
            psi.WorkingDirectory = dir;

            // Forward any arguments, e.g. SAB-Setup.exe --uninstall
            string[] argv = Environment.GetCommandLineArgs();
            if (argv.Length > 1)
                psi.Arguments = string.Join(" ", argv, 1, argv.Length - 1);

            Process.Start(psi);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "SAB Setup could not start.\r\n\r\n" + ex.Message,
                "SAB Setup",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }
}
