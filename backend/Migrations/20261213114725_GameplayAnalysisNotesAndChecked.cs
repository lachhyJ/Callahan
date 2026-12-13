using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Callahan.Api.Migrations
{
    /// <inheritdoc />
    public partial class GameplayAnalysisNotesAndChecked : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "WarningsHidden",
                table: "GameplayAnalyses");

            migrationBuilder.AddColumn<string>(
                name: "CheckedFlagsJson",
                table: "GameplayAnalyses",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Notes",
                table: "GameplayAnalyses",
                type: "TEXT",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CheckedFlagsJson",
                table: "GameplayAnalyses");

            migrationBuilder.DropColumn(
                name: "Notes",
                table: "GameplayAnalyses");

            migrationBuilder.AddColumn<bool>(
                name: "WarningsHidden",
                table: "GameplayAnalyses",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);
        }
    }
}
