# Standard examples used as test fixtures

Published examples that ship with the standards, not made-up records
(see `~/.claude` memory "no synthetic data": bills, statements and invoices
come from the standards' own examples or from real records).

| File | Standard and source | Read |
|---|---|---|
| `ofx-2.0.1-stmtrs-example.xml` | The bank statement response example of the OFX 2.0.1 specification (XML), as mirrored with libofx's sample files: `stuff.mit.edu/afs/sipb/project/libofx/src/libofx-0.8.0/doc/ofx_sample_files/ofx_spec201_stmtrs_example.xml`. Values transcribed element by element; layout as the specification's XML. | 2026-10-23 |
| `ofx-1.6-stmtrs-example.ofx` | The same example in the OFX 1.6 specification (SGML: leaf elements without closing tags), as mirrored in KDE Skrooge's import tests: `lxr.kde.org/source/office/skrooge/tests/input/skgtestimportofx/ofx_spec160_stmtrs_example.ofx`. It is the 1996 edition of the 1999 statement above: same bank, account and FITIDs, so imported after the 2.0.1 file it is an overlapping statement. | 2026-10-23 |
| `peppol-examples.ts` | Peppol BIS Billing 3.0 (EN 16931) examples, `github.com/OpenPEPPOL/peppol-bis-invoice-3/rules/examples`: `base-example.xml` (invoice Snippet1, 1,656.25 EUR), `base-creditnote-correction.xml` (credit note for it), `Vat-category-S.xml` (another invoice numbered Snippet1, 8,550 EUR). Each value as the file gives it. | 2026-10-23 |
| `peppol-order-uc1.xml` | Peppol BIS Ordering 3.0, Order use case 1, `github.com/OpenPEPPOL/poacc-upgrade-3/rules/examples/Order use cases/UC1_Order.xml`: order 1 of 2013-07-01 from City Hospital to The Supplier AB, three lines, 115 EUR before 28.75 of tax; the file as published (its facts as `ORDER_UC1` in `peppol-examples.ts`). | 2026-10-23 |
| `green-button-usage-summary-example.xml` | The Green Button Alliance's bill-mapping guide (`greenbuttonalliance.org/utility-bill-data`), Step 3: the UsageSummary for its example monthly electricity bill ("Imaginary Power & Light", service from 2024-11-09 for 32 days, 347 kWh, $68.27). Every element and value as the guide gives them, in its order; the namespace is ESPI's. | 2026-10-23 |
| `pact-openapi-3.0.3.yaml` | WBCSD PACT Technical Specifications 3.0.3 (OpenAPI 3.1), `github.com/wbcsd/data-exchange-protocol/spec/v3/openapi.yaml`, as published; `components.schemas.ProductFootprint` is what V2's footprint export is checked against (`scripts/oracle/validate_exports.py`). | 2026-10-23 |
| `ghg-protocol-ch9.schema.json` | Written by LCAPIX, not published by the GHG Protocol (which has no machine-readable schema): the required information of the Corporate Standard's chapter 9 as a JSON Schema, citing it, for the facility inventory export. | 2026-10-23 |
| `peppol/*.xml` | The eight Peppol BIS Billing 3.0 examples, `github.com/OpenPEPPOL/peppol-bis-invoice-3/rules/examples`, as published. OpenPeppol copyright; the BIS 3.0.21 page publishes them under the EC-CEN agreement "allowing derivate works to be developed and distributed with no additional licensing requirements". SHA-256 as in `~/lca/corpus/SOURCES.md`. | 2026-11-03 |
| `ubl/*.xml` | The OASIS UBL 2.1 invoice and credit note examples, `docs.oasis-open.org/ubl/os-UBL-2.1/xml/`, as published; the OASIS notice permits copying and distribution. | 2026-11-03 |

The Factur-X and ZUGFeRD PDFs and the SDS stay in `~/lca/corpus` (each file's own licence is not confirmed); the
tests that read them skip where that folder is absent.
