-- ferrobase migration, format 1
-- up
CREATE TABLE "mail_notices" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "mailbox" TEXT NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_mail_notices_sent" CHECK ("sent" IN (0, 1)),
    "users" TEXT CONSTRAINT "ck_mail_notices_users" CHECK (json_valid("users")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_mail_notices:mailbox,sent" ON "mail_notices" ("mailbox", "sent");
CREATE INDEX "ix_mail_notices:_seq" ON "mail_notices" ("_seq");
CREATE TABLE "mail_settings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "important_only" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_mail_settings_important_only" CHECK ("important_only" IN (0, 1)),
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_mail_settings:user" ON "mail_settings" ("user");
CREATE INDEX "ix_mail_settings:_seq" ON "mail_settings" ("_seq");
-- down
-- This step loses the data of: mail_notices, mail_settings
DROP TABLE "mail_notices";
DROP TABLE "mail_settings";
