using EffectSystem.Domain;

namespace Consumer.Infrastructure;

/// <summary>Consumer forwarding a reconstructed deadline instead of its incoming value</summary>
public static class ReconstructedDeadline
{
    /// <summary>Invalid reconstruction at a downstream operation boundary</summary>
    /// <param name="deadline">Deadline to preserve</param>
    /// <param name="clock">Clock of the reconstructed deadline</param>
    /// <param name="token">Caller cancellation forwarded unchanged</param>
    /// <returns>Downstream operation completion</returns>
    public static Task Forward(Deadline deadline, TimeProvider clock, CancellationToken token) =>
        Receive(Deadline.FromBudget(clock, deadline.RemainingForRemoteCall()), token);

    /// <summary>Downstream boundary for the forwarded deadline</summary>
    /// <param name="deadline">Deadline received from the caller</param>
    /// <param name="token">Caller cancellation</param>
    /// <returns>Completed downstream operation</returns>
    private static Task Receive(Deadline deadline, CancellationToken token) => Task.CompletedTask;
}
