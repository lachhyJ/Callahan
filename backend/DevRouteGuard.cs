namespace Callahan.Api;

// Keeps the dev-only routes (dev-login, seed) out of reach of a web page the
// developer happens to have open: they need no token and take no body, so any site
// could otherwise have the browser POST to them, and CORS only hides the reply.
// A browser labels such a request; curl, Playwright's request API and the scripts
// send neither header and pass.
public static class DevRouteGuard
{
    public static async ValueTask<object?> RefuseOtherSites(EndpointFilterInvocationContext context, EndpointFilterDelegate next) =>
        FromAnotherSite(context.HttpContext.Request)
            ? Results.StatusCode(StatusCodes.Status403Forbidden)
            : await next(context);

    private static bool FromAnotherSite(HttpRequest request)
    {
        if (request.Headers["Sec-Fetch-Site"].ToString().Equals("cross-site", StringComparison.OrdinalIgnoreCase)) return true;
        var origin = request.Headers.Origin.ToString();
        // "null", sent by a sandboxed frame, doesn't parse and so counts as another site.
        return origin.Length > 0 && !(Uri.TryCreate(origin, UriKind.Absolute, out var uri) && uri.IsLoopback);
    }
}
