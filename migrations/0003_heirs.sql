-- ferrobase migration, format 1
-- up
CREATE TABLE "mail_heirs" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "mailbox" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_mail_heirs:mailbox" ON "mail_heirs" ("mailbox");
CREATE INDEX "ix_mail_heirs:_seq" ON "mail_heirs" ("_seq");
-- down
-- This step loses the data of: mail_heirs
DROP TABLE "mail_heirs";
