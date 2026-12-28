using System.Text.Json;
using Windows.ApplicationModel;
using Windows.ApplicationModel.AppService;
using Windows.Foundation.Collections;

namespace MochiPaw.GameBarBridge;

internal static class Program
{
    private const string PipeName = "MochiPaw.GameBarOverlay";
    private const string AppServiceName = "com.catstack.mochipaw.overlay";
    // Leave headroom for the desktop's two-second pipe deadline.
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromMilliseconds(1500);

    private static async Task Main()
    {
        using var mutex = new Mutex(false, @"Local\MochiPaw.GameBarBridge", out var firstInstance);
        if (!firstInstance) return;

        while (true)
        {
            try
            {
                await PipeExchange.ServeOnceAsync(PipeName, ForwardToWidgetAsync, RequestTimeout, CancellationToken.None);
            }
            catch (Exception error)
            {
                System.Diagnostics.Trace.TraceError("Game Bar pipe error: {0}", error.Message);
                await Task.Delay(250);
            }
        }
    }

    private static async Task<Dictionary<string, object?>> ForwardToWidgetAsync(string line, CancellationToken token)
    {
        if (string.IsNullOrWhiteSpace(line))
        {
            return new Dictionary<string, object?> { ["accepted"] = false, ["error"] = "empty request" };
        }

        try
        {
            using var document = JsonDocument.Parse(line);
            var request = ToValueSet(document.RootElement);
            using var connection = new AppServiceConnection
            {
                AppServiceName = AppServiceName,
                PackageFamilyName = Package.Current.Id.FamilyName,
            };

            var connectionStatus = await connection.OpenAsync().AsTask(token).WaitAsync(token);
            if (connectionStatus != AppServiceConnectionStatus.Success)
            {
                return new Dictionary<string, object?>
                {
                    ["accepted"] = false,
                    ["error"] = $"AppService connection failed: {connectionStatus}",
                };
            }

            token.ThrowIfCancellationRequested();
            var response = await connection.SendMessageAsync(request).AsTask(token).WaitAsync(token);
            if (response.Status != AppServiceResponseStatus.Success)
            {
                return new Dictionary<string, object?>
                {
                    ["accepted"] = false,
                    ["error"] = $"AppService request failed: {response.Status}",
                };
            }

            return response.Message.ToDictionary(pair => pair.Key, pair => (object?)pair.Value);
        }
        catch (Exception error) when (!token.IsCancellationRequested)
        {
            return new Dictionary<string, object?>
            {
                ["accepted"] = false,
                ["error"] = error.Message,
            };
        }
    }

    private static ValueSet ToValueSet(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("IPC request must be a JSON object.");

        var values = new ValueSet();
        foreach (var property in element.EnumerateObject())
        {
            object? value = property.Value.ValueKind switch
            {
                JsonValueKind.String => property.Value.GetString(),
                JsonValueKind.True => true,
                JsonValueKind.False => false,
                JsonValueKind.Number when property.Value.TryGetInt32(out var integer) => integer,
                JsonValueKind.Number => property.Value.GetDouble(),
                _ => null,
            };
            if (value is not null) values[property.Name] = value;
        }
        return values;
    }
}
