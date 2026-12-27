// SPDX-FileCopyrightText: 2026 InfinityXCat
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

#nullable enable
using System;
using System.Buffers;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MochiPaw.GameBarBridge;

internal static class PipeExchange
{
    private const int MaxRequestBytes = 64 * 1024;

    // Keep the listener idle indefinitely, then use one deadline for the
    // entire connection so even an incomplete line cannot block the next poll.
    internal static async Task ServeOnceAsync(
        string name,
        Func<string, CancellationToken, Task<Dictionary<string, object?>>> forward,
        TimeSpan timeout,
        CancellationToken shutdown)
    {
        await using var pipe = new NamedPipeServerStream(
            name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
        await pipe.WaitForConnectionAsync(shutdown);

        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(shutdown);
        deadline.CancelAfter(timeout);
        var token = deadline.Token;
        try
        {
            var line = await ReadRequestAsync(pipe, token);
            if (line == null) return;
            var response = await forward(line, token).WaitAsync(token);
            // No buffered writer to flush after the deadline has elapsed.
            var data = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(response) + "\n");
            await pipe.WriteAsync(data.AsMemory(), token);
        }
        catch (OperationCanceledException) when (deadline.IsCancellationRequested && !shutdown.IsCancellationRequested)
        {
            // Drop this connection. The desktop can reconnect on its next poll.
        }
        catch (IOException)
        {
            // The desktop may exit or stop waiting while a reply is in flight.
        }
    }

    internal static async Task<string?> ReadRequestAsync(Stream pipe, CancellationToken token)
    {
        var buffer = ArrayPool<byte>.Shared.Rent(MaxRequestBytes);
        try
        {
            int offset = 0;
            while (offset < MaxRequestBytes)
            {
                int count = await pipe.ReadAsync(buffer.AsMemory(offset, MaxRequestBytes - offset), token);
                if (count == 0) return null;
                int end = Array.IndexOf(buffer, (byte)'\n', offset, count);
                if (end >= 0) return Encoding.UTF8.GetString(buffer, 0, end);
                offset += count;
            }
            return null; // No complete request within the size limit.
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }
}
