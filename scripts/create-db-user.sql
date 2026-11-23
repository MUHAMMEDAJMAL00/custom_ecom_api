-- Least-privilege MySQL accounts for the platform API (security report M4).
-- The API must never connect as root: a bug or a stolen server would then control the
-- whole MySQL server, every other database on it, and its files.
--
-- Run once as an administrator, after replacing both passwords with long random values
-- (node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"):
--   mysql -u root -p < scripts/create-db-user.sql
-- Then set DB_USER=platform_app and DB_PASSWORD=... in .env, and use platform_migrate
-- only when running migrations (npx sequelize-cli db:migrate).
--
-- Change the host ('localhost') if the API runs on another machine than MySQL.

-- 1. Application user: reads and writes rows of this database only. No DDL, no FILE,
--    no GRANT, no access to other databases.
CREATE USER IF NOT EXISTS 'platform_app'@'localhost' IDENTIFIED BY 'CHANGE_ME_app_password';
GRANT SELECT, INSERT, UPDATE, DELETE ON `custom_ecom_platform`.* TO 'platform_app'@'localhost';

-- 2. Migration user: may change the schema of this database only.
CREATE USER IF NOT EXISTS 'platform_migrate'@'localhost' IDENTIFIED BY 'CHANGE_ME_migrate_password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX, REFERENCES
  ON `custom_ecom_platform`.* TO 'platform_migrate'@'localhost';

FLUSH PRIVILEGES;
