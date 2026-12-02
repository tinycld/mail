package mail

import (
	"encoding/json"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
)

// attachmentNamesField maps each stored attachment file name to the name it
// was attached under. PocketBase rewrites a stored name (lower case, symbols
// removed, a random suffix, and everything after the first dot of a long
// name taken as the extension), so "Invoice (No. 6700).pdf" cannot be
// recovered from the stored name alone.
const attachmentNamesField = "attachment_names"

// addAttachment queues f on the record's attachments and records the name it
// was attached under.
func addAttachment(record *core.Record, f *filesystem.File) {
	record.Set("attachments+", f)
	names := readAttachmentNames(record)
	names[f.Name] = f.OriginalName
	setAttachmentNames(record, names)
}

// pruneAttachmentNames drops the names of files no longer on the record.
func pruneAttachmentNames(record *core.Record) {
	names := readAttachmentNames(record)
	kept := make(map[string]string, len(names))
	for _, stored := range record.GetStringSlice("attachments") {
		if name, ok := names[stored]; ok {
			kept[stored] = name
		}
	}
	setAttachmentNames(record, kept)
}

// attachmentName is the name a stored attachment was attached under. A file
// stored before the names were recorded falls back to its stored name
// without PocketBase's random suffix.
func attachmentName(record *core.Record, stored string) string {
	if name := readAttachmentNames(record)[stored]; name != "" {
		return name
	}
	return originalAttachmentName(stored)
}

func readAttachmentNames(record *core.Record) map[string]string {
	out := map[string]string{}
	raw := record.GetString(attachmentNamesField)
	if raw == "" {
		return out
	}
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return map[string]string{}
	}
	return out
}

func setAttachmentNames(record *core.Record, names map[string]string) {
	if len(names) == 0 {
		record.Set(attachmentNamesField, nil)
		return
	}
	data, err := json.Marshal(names)
	if err != nil {
		return
	}
	record.Set(attachmentNamesField, string(data))
}
