/// <reference path="../pb_data/types.d.ts" />
// The name each attachment was attached under, keyed by its stored file name.
// PocketBase rewrites a stored name past recovery ("Invoice (No. 6700).pdf"
// is stored as "invoice_no_<random>.6700.pdf"), so the original is kept here.
// Server-written only.
migrate(
    app => {
        const messages = app.findCollectionByNameOrId('mail_messages')
        messages.fields.add(
            new Field({
                id: 'mail_messages_attachment_names',
                name: 'attachment_names',
                type: 'json',
                maxSize: 100000,
            })
        )
        app.save(messages)
    },
    app => {
        const messages = app.findCollectionByNameOrId('mail_messages')
        messages.fields.removeById('mail_messages_attachment_names')
        app.save(messages)
    }
)
