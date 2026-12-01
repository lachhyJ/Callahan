using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Callahan.Api.Migrations
{
    /// <inheritdoc />
    public partial class GarminExtraName : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "GarminExtraName",
                table: "ActivitySessionTypes",
                type: "TEXT",
                nullable: true);

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 4,
                columns: new[] { "GarminExtraName", "GarminName" },
                values: new object[] { "Throws", "Throws Solo" });

        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "GarminExtraName",
                table: "ActivitySessionTypes");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 4,
                column: "GarminName",
                value: "Throws");
        }
    }
}
