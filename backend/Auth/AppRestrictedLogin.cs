using KeshavSingh.Core;

namespace Admin.Api.Auth;

/// <summary>
/// The login-time confinement check for accounts restricted to a single application. Shared by
/// every path that ends in a session — password + 2FA (<c>SsoController</c>), passkeys
/// (<c>PasskeyController</c>) and social sign-in (<c>OAuthController</c>) — so no sign-in route
/// skips it.
/// </summary>
/// <remarks>
/// The <c>appKey</c> is supplied by the calling client, so this is a usability gate and defence in
/// depth, not an API boundary on its own: a token issued to a confined account is still a normal
/// bearer token wherever it is presented.
/// </remarks>
public static class AppRestrictedLogin
{
    /// <summary>
    /// Checks whether an account is restricted to a single application/portal:
    /// - MobileUser can only access the mobile app (appKey "mobile" or "famsphere").
    /// - StudioUser can only access AnimStudio (appKey "studio" or "animstudio").
    /// Admin or Editor lifts the confinement.
    /// </summary>
    public static bool IsRestrictedAppUser(IEnumerable<string>? roles, string? appKey, out string? refusalMessage)
    {
        refusalMessage = null;
        if (roles is null) return false;
        var list = roles as IReadOnlyCollection<string> ?? roles.ToList();
        if (list.Count == 0) return false;

        var hasAdminOrEditor = list.Contains(Roles.Admin, StringComparer.OrdinalIgnoreCase) ||
                               list.Contains(Roles.Editor, StringComparer.OrdinalIgnoreCase);
        if (hasAdminOrEditor) return false;

        if (list.Contains("MobileUser", StringComparer.OrdinalIgnoreCase))
        {
            var isMobile = string.Equals(appKey, "mobile", StringComparison.OrdinalIgnoreCase) ||
                           string.Equals(appKey, "famsphere", StringComparison.OrdinalIgnoreCase);
            if (!isMobile)
            {
                refusalMessage = "Access denied. Mobile accounts can only sign into the mobile application and cannot access web portals.";
                return true;
            }
        }

        if (list.Contains(AppScopedRoles.StudioUser, StringComparer.OrdinalIgnoreCase))
        {
            var isStudio = string.Equals(appKey, "studio", StringComparison.OrdinalIgnoreCase) ||
                           string.Equals(appKey, "animstudio", StringComparison.OrdinalIgnoreCase);
            if (!isStudio)
            {
                refusalMessage = "Access denied. This account is restricted to AnimStudio and cannot access other services without administrator approval.";
                return true;
            }
        }

        return false;
    }
}
