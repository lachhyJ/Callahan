using Microsoft.AspNetCore.Authorization;

namespace Callahan.Api.Services;

// Marks a route the Garmin watch app calls, so its token works there.
[AttributeUsage(AttributeTargets.Method)]
public sealed class AllowWatchTokenAttribute : Attribute;

// The watch's token is compiled into its build, so a copied file is a copied token.
// This keeps such a copy to the few routes the watch needs: on any route not marked
// [AllowWatchToken] it is refused. Every other token passes untouched.
//
// It sits in both the default and the fallback policy (Program.cs). An [Authorize]
// that names its own policy or roles replaces the default one, so a policy added
// later has to carry this requirement too.
public sealed class WatchTokenScopeRequirement : IAuthorizationRequirement;

public sealed class WatchTokenScopeHandler : AuthorizationHandler<WatchTokenScopeRequirement>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext context, WatchTokenScopeRequirement requirement)
    {
        var isWatch = context.User.HasClaim(WatchTokenStore.ClientClaim, WatchTokenStore.WatchClient);
        var marked = (context.Resource as HttpContext)?.GetEndpoint()?.Metadata.GetMetadata<AllowWatchTokenAttribute>() is not null;
        if (!isWatch || marked) context.Succeed(requirement);
        return Task.CompletedTask;
    }
}
