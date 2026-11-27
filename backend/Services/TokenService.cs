using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.IdentityModel.Tokens;

namespace Callahan.Api.Services;

public class TokenService
{
    private readonly string _secret;

    public TokenService(IConfiguration config)
    {
        _secret = config["Auth:JwtSecret"]
            ?? throw new InvalidOperationException("Auth:JwtSecret is not configured.");
    }

    public string GenerateToken(string username) => Generate(username, watch: false).Token;

    // The Garmin data field's token. Same lifetime and signing as a session token,
    // plus a client claim and a jti so the server can tell it apart from a browser
    // session and recognise which build of it the watch is carrying.
    public (string Token, WatchTokenRecord Record) GenerateWatchToken(string username)
    {
        var (token, record) = Generate(username, watch: true);
        return (token, record!);
    }

    private (string Token, WatchTokenRecord? Record) Generate(string username, bool watch)
    {
        var claims = new List<Claim> { new(ClaimTypes.Name, username) };
        var jti = Guid.NewGuid().ToString("N");
        if (watch)
        {
            claims.Add(new Claim(WatchTokenStore.ClientClaim, WatchTokenStore.WatchClient));
            claims.Add(new Claim(JwtRegisteredClaimNames.Jti, jti));
        }

        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_secret));
        var credentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var expires = DateTime.UtcNow.AddDays(30);

        var token = new JwtSecurityToken(claims: claims, expires: expires, signingCredentials: credentials);
        var written = new JwtSecurityTokenHandler().WriteToken(token);
        return (written, watch ? new WatchTokenRecord(jti, expires) : null);
    }
}
