# Contributing

Thank you for taking a look!

## Report a problem

Open an issue with:

- what you did, what you expected, and what happened
- your browser and its version
- a **small, made-up** XSD (and XML) that shows the problem

Please never attach confidential schemas or real business data.

## Change the code

1. Keep it plain JavaScript: no dependencies, no ES modules (they don't work from `file://`).
2. Never make network requests, and never use `innerHTML` with data from files.
3. Rebuild the single file: `python build/merge.py app dist/xsd-xml-form-builder.html`
4. Check that every sample still works: load the XSD, load its `*-sample.xml`, and preview. The data must be unchanged.
5. Open a pull request with one change at a time.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the code fits together.
