# Family Dashboard: one small container. The SQLite database, backups and sign-in keys live in /app/data (mount a volume).
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Directory.Build.props FamilyDashboard.slnx ./
COPY src/FamilyDashboard.Core/FamilyDashboard.Core.csproj src/FamilyDashboard.Core/
COPY src/FamilyDashboard.Infrastructure/FamilyDashboard.Infrastructure.csproj src/FamilyDashboard.Infrastructure/
COPY src/FamilyDashboard.Web/FamilyDashboard.Web.csproj src/FamilyDashboard.Web/
RUN dotnet restore src/FamilyDashboard.Web/FamilyDashboard.Web.csproj
COPY src/ src/
RUN dotnet publish src/FamilyDashboard.Web/FamilyDashboard.Web.csproj -c Release -o /out --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out .
RUN mkdir -p /app/data && chown -R $APP_UID /app/data
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080 \
    TZ=Asia/Singapore \
    App__Database="Data Source=/app/data/family.db" \
    App__BackupFolder=/app/data/backups \
    App__KeysFolder=/app/data/keys
VOLUME /app/data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD ["dotnet", "FamilyDashboard.Web.dll", "--healthcheck"]
ENTRYPOINT ["dotnet", "FamilyDashboard.Web.dll"]
