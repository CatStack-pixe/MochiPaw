// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using MochiPaw.GameBarBridge;
using Xunit;

namespace MochiPaw.GameBarWidget.Tests;

public class PipeExchangeTests
{
    private readonly string pipeName = "MochiPaw.Tests." + Guid.NewGuid().ToString("N");
    private static readonly TimeSpan Limit = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan Deadline = TimeSpan.FromMilliseconds(300);

    private NamedPipeClientStream Client() =>
        new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);

    private static Task<Dictionary<string, object?>> Reply(string line, CancellationToken token)
    {
        return Task.FromResult(new Dictionary<string, object?> { ["accepted"] = line == "ping" });
    }

    private async Task VerifyNextConnection()
    {
        using var limit = new CancellationTokenSource(Limit);
        var server = PipeExchange.ServeOnceAsync(pipeName, Reply, Limit, limit.Token);
        using var client = Client();
        await client.ConnectAsync(limit.Token);
        await client.WriteAsync(Encoding.UTF8.GetBytes("pi"), limit.Token);
        await client.WriteAsync(Encoding.UTF8.GetBytes("ng\n"), limit.Token);
        using var reader = new StreamReader(client);
        Assert.Equal("{\"accepted\":true}", await reader.ReadLineAsync(limit.Token));
        await server;
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public async Task RequestLimit_CountsUtf8BytesIncludingNewline(int excessBytes)
    {
        const string prefix = "猫";
        var payload = prefix + new string('a', 64 * 1024 - Encoding.UTF8.GetByteCount(prefix) - 1 + excessBytes);
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(payload + "\n"));
        var line = await PipeExchange.ReadRequestAsync(stream, CancellationToken.None);
        Assert.Equal(excessBytes == 0 ? payload : null, line);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MissingNewline_ReleasesPipeWithoutForwarding(bool disconnect)
    {
        using var limit = new CancellationTokenSource(Limit);
        var server = PipeExchange.ServeOnceAsync(pipeName,
            (_, _) => throw new InvalidOperationException("A partial message must not be forwarded"),
            Deadline, limit.Token);
        using (var client = Client())
        {
            await client.ConnectAsync(limit.Token);
            await client.WriteAsync(Encoding.UTF8.GetBytes("ping"), limit.Token);
            if (disconnect) client.Dispose();
            await server.WaitAsync(limit.Token);
        }
        await VerifyNextConnection();
    }

    [Fact]
    public async Task HungForward_CancelsOperationAndReleasesPipe()
    {
        using var limit = new CancellationTokenSource(Limit);
        var blocked = new TaskCompletionSource<Dictionary<string, object?>>(TaskCreationOptions.RunContinuationsAsynchronously);
        CancellationToken forwarded = default;
        var server = PipeExchange.ServeOnceAsync(pipeName, (_, token) =>
        {
            forwarded = token;
            return blocked.Task;
        }, Deadline, limit.Token);
        using (var client = Client())
        {
            await client.ConnectAsync(limit.Token);
            await client.WriteAsync(Encoding.UTF8.GetBytes("ping\n"), limit.Token);
            await server.WaitAsync(limit.Token);
        }
        Assert.True(forwarded.IsCancellationRequested);
        await VerifyNextConnection();
        blocked.SetResult(new Dictionary<string, object?>());
    }

    [Fact]
    public async Task Shutdown_CancelsIdleListener()
    {
        using var shutdown = new CancellationTokenSource();
        var server = PipeExchange.ServeOnceAsync(pipeName, Reply, Deadline, shutdown.Token);
        shutdown.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => server.WaitAsync(Limit));
    }
}
