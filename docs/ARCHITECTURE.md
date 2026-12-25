# How the code works

Everything is plain JavaScript that shares one global object, `App`. ES modules are avoided because `import` fails when a page is opened from disk (`file://`). The script order in `app/index.html` matters: `app.js` first, `main.js` last.

## Data flow

```
picked files -> { path: text }                 main.js
  -> App.loadSchemaSet(files, entryPath)       schema-loader.js
  -> App.buildModel(set)                       xsd-parser.js
  -> App.buildForm(root, container, model)     form-builder.js   returns a binding
     App.fillForm(binding, xmlRoot)            optional: fill from XML, returns issues
     App.validateForm(binding)                 returns messages
  -> App.toXml(binding, model)                 xml-writer.js     returns the XML text
```

## Files in `app/js`

| File | Role |
|---|---|
| `app.js` | The `App` object and small DOM helpers |
| `schema-loader.js` | Follows includes and imports, and reports missing files |
| `xsd-parser.js` | Turns the schemas into a simple model of elements, types and attributes |
| `simple-types.js` | Input controls, value checks and the ⚄ generator |
| `form-builder.js` | Draws the form, and fills it from XML |
| `xml-writer.js` | Writes the XML and handles namespace prefixes |
| `main.js` | Connects the buttons and pickers to the rest |

## Finding referenced schemas

Each `schemaLocation` is resolved relative to the file that contains it. If that path isn't among the loaded files, the loader tries the file name, then the target namespace. Each file is loaded once, so circular references are safe. Nothing is ever fetched from a URL.

## The binding tree

Each part of the form returns a binding with `node`, `hasContent()`, `validate()`, `write(writer)` and `consume(cursor, ctx)`. A new kind of field needs these same functions.

## Design rules

- File content is untrusted: use `textContent`, `.value` or `App.el`, never `innerHTML`.
- The Content Security Policy in `index.html` blocks network access. Keep it.
- A mismatch while filling from XML never stops the fill. It is reported with its path.
