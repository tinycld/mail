-- ferrobase migration, format 1
-- up
CREATE TABLE "mail_arrivals" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "delivered_address" TEXT,
    "delivered_to" TEXT,
    "from_address" TEXT,
    "from_name" TEXT,
    "has_attachments" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_mail_arrivals_has_attachments" CHECK ("has_attachments" IN (0, 1)),
    "is_automatic" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_mail_arrivals_is_automatic" CHECK ("is_automatic" IN (0, 1)),
    "mailbox" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "received_at" INTEGER NOT NULL CONSTRAINT "ck_mail_arrivals_received_at" CHECK ("received_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "subject" TEXT,
    "thread" TEXT NOT NULL,
    "verdict" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_mail_arrivals:message" ON "mail_arrivals" ("message");
CREATE INDEX "ix_mail_arrivals:mailbox,received_at" ON "mail_arrivals" ("mailbox", "received_at");
CREATE INDEX "ix_mail_arrivals:thread" ON "mail_arrivals" ("thread");
CREATE INDEX "ix_mail_arrivals:delivered_to" ON "mail_arrivals" ("delivered_to");
CREATE INDEX "ix_mail_arrivals:received_at" ON "mail_arrivals" ("received_at");
CREATE INDEX "ix_mail_arrivals:_seq" ON "mail_arrivals" ("_seq");
-- down
-- This step loses the data of: mail_arrivals
DROP TABLE "mail_arrivals";
