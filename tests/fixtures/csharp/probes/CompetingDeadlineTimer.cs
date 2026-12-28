using EffectSystem.Domain;

namespace Consumer.Infrastructure;

/// <summary>Consumer timeout competing with the runtime deadline owner</summary>
public static class CompetingDeadlineTimer
{
    /// <summary>Invalid second cancellation source derived from an incoming deadline</summary>
    /// <param name="deadline">Deadline owned by the caller</param>
    public static void Schedule(Deadline deadline)
    {
        using var source = new CancellationTokenSource(deadline.RemainingForRemoteCall());
    }
}
