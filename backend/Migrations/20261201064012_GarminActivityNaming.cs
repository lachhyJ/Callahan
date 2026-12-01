using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Callahan.Api.Migrations
{
    /// <inheritdoc />
    public partial class GarminActivityNaming : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ClubName",
                table: "Seasons",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GarminName",
                table: "ActivitySessionTypes",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "GarminNameManual",
                table: "Activities",
                type: "INTEGER",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "GarminNamePending",
                table: "Activities",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "GarminNameSet",
                table: "Activities",
                type: "TEXT",
                nullable: true);

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 1,
                column: "GarminName",
                value: "{city} - HS Intervals");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 2,
                column: "GarminName",
                value: "{city} - Speed");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 3,
                column: "GarminName",
                value: "{city} - Easy Run");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 4,
                column: "GarminName",
                value: "Throws");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 5,
                column: "GarminName",
                value: "Throws");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 6,
                column: "GarminName",
                value: "Pod");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 7,
                column: "GarminName",
                value: "{club} Training");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 9,
                column: "GarminName",
                value: "Field 1");

            migrationBuilder.UpdateData(
                table: "ActivitySessionTypes",
                keyColumn: "Id",
                keyValue: 10,
                column: "GarminName",
                value: "Field 2");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ClubName",
                table: "Seasons");

            migrationBuilder.DropColumn(
                name: "GarminName",
                table: "ActivitySessionTypes");

            migrationBuilder.DropColumn(
                name: "GarminNameManual",
                table: "Activities");

            migrationBuilder.DropColumn(
                name: "GarminNamePending",
                table: "Activities");

            migrationBuilder.DropColumn(
                name: "GarminNameSet",
                table: "Activities");
        }
    }
}
