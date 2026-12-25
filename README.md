# XSD/XML Form Builder

Turn an XSD schema into a form in your browser, fill it in, and save the result as XML.

It is **one HTML file**. There is nothing to install, no server, and no network access, so it also works on locked-down laptops.

**[Try the live demo](https://prakashtinator.github.io/xsd-xml-form-builder/dist/xsd-xml-form-builder.html)**: it runs in your browser, and your files stay on your computer.

![The form built from the sample invoice schema](docs/screenshot.png)

## Why

Testing an XML integration often means writing XML files by hand from an XSD. That is slow and error-prone. This tool gives you a form with the right fields, dropdowns and checks, and writes the XML for you.

## Quick start

1. Download [`dist/xsd-xml-form-builder.html`](dist/xsd-xml-form-builder.html) and open it in Chrome or Edge.
2. Load a schema:
   - **Load XSD file(s)…** for a schema in one file.
   - **Load folder…** when the schema refers to other files. Pick the top folder that contains *all* of them.
3. If asked, choose the entry XSD and the root element.
4. Fill in the form, or start from existing data with **Load XML…** or **Paste XML…**.
5. **Preview XML**, copy it, or **Download XML**.

No schema at hand? Try the ones in [`samples/`](samples/).

## Features

- Follows `xs:include` and `xs:import` across folders, including `../` paths
- Supports sequence, choice, all, repeating elements, attributes, groups of attributes, type extension, abstract types (`xsi:type`), lists, nillable, default and fixed values, and `xs:any`
- Date pickers, checkboxes, number fields, and dropdowns for enumerations
- Checks required fields, patterns, lengths, ranges and digits before preview or download
- Fills the form from an existing XML file and lists everything that doesn't match, with its path
- **⚄** button that generates unique test values (optional prefix + timestamp)
- Hides empty optional fields, so large schemas stay readable
- Keeps the namespace prefixes used in your schema

## Privacy

Your files stay on your computer. The page's Content Security Policy blocks network requests, and `schemaLocation` URLs are never fetched.

## Known limitations

- This is practical checking, **not full XSD validation**. For example, `key`, `keyref` and `unique` are not checked.
- `xs:dateTime`: the time zone (`Z`, `+01:00`) is dropped.
- Substitution groups and abstract *elements* are not supported.
- `xs:union` is shown as plain text without type checks. `xs:anyAttribute` is ignored.
- `xs:redefine` and `xs:override` are only partly handled and may give wrong results.
- Text mixed between child elements is ignored.

Always validate important XML with a full XSD validator.

## Development

Plain JavaScript, no dependencies. Open `app/index.html` directly in the browser, edit, and refresh.

Build the single file (needs Python 3):

```
python build/merge.py app dist/xsd-xml-form-builder.html
```

| Folder | Contents |
|---|---|
| `app/` | Source: HTML, CSS and JavaScript |
| `build/` | Script that merges `app/` into one HTML file |
| `dist/` | The built file, ready to use |
| `samples/` | Example schemas and XML files, with invented data |
| `docs/` | [How the code works](docs/ARCHITECTURE.md) |

Bug reports and ideas are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
