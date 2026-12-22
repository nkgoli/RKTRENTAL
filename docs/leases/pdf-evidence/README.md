# Signed agreement PDF inspection

All people, accounts, addresses, agreements, signatures and addendum references in these samples are synthetic. The samples are generated directly by `tests/esign/pdf.test.ts`; no database or customer records are used.

The renderer prints the same document people review and sign on screen, read from the immutable snapshot: the parties, home and term, rent and charges, numbered terms, house rules, disclosures, addendums and signatures. Disclosures are set in 12-point type, and in bold where the template marks them, because several states ask for that. Typed names are drawn in a handwriting face, or in plain type when it lacks a letter.

A signature record follows on its own page: the agreement, version, times and SHA-256, the consent wording, and for each signer the name, email, phone, time and account that signed. Addendum names, IDs and content hashes identify the separately preserved files; the renderer does not invent signatures inside those originals.

Wording nobody agreed to, such as unselected template options, is not printed. The PDF embeds the complete `agreement-snapshot.json` and `signature-evidence.json`, so the original structured values and Unicode names can be recovered exactly. `ActualText` surrounds each drawn line. Some plain text extractors ignore this information and reorder right-to-left characters or lose contextual glyph mappings; the inspection script checks the logical marked text and independently checks ordinary fields through pypdf extraction. Rendering was checked separately.

## Verification

Observed on 2026-12-22 for the layout above.

- Ten renderer tests passed: every agreed term, the order of the document, 12-point and bold disclosures, long names and values, identical bytes on retry, missing or partial evidence, unsupported characters and multilingual names.
- With `RUN_DB_INTEGRATION=1`, `tests/db/individual-signing.test.ts` and `tests/db/lease-archive.test.ts` passed: 24 tests against a disposable PostgreSQL cluster.
- PyMuPDF rendered all 19 pages of four samples (7, 4, 4 and 4) and every page was looked at. `inspect_pdfs.py` found no word outside the margins, and its text checks passed.

## Verification of the first layout

Observed on 2026-10-21, before the layout above. That layout also printed the whole review record.

- Seven renderer tests passed: full long content and financial terms, three actual signers, frozen attachment recovery, missing/partial evidence rejection, unsupported character rejection, multilingual preflight and rendering, renewal/addendum references, deterministic repeated PDF bytes, and truthful legacy summary wording.
- Twelve existing lease-create tests also passed. Project typecheck and scoped ESLint passed.
- PyMuPDF rendered all 22 pages. Every final page was visually inspected in contact sheets; the signature pages were also inspected at page size. No clipped text, missing tested glyphs, overlap, or incorrect page numbering remained.
- Independent page word bounding-box checks and logical text checks passed. The long agreement includes its last agreed sentence in both the operative terms and the frozen review record.
- The three retained sample files are `synthetic-long-signed-agreement.pdf` (10 pages), `synthetic-renewal-with-addendum-reference.pdf` (6 pages), and `synthetic-multiscript-signatures.pdf` (6 pages). Exact sizes and SHA-256 values are recorded in `inspection-results.json`.
- Tested names include Zoë García, 李明, Олена Коваль, محمد أحمد, אביגיל, and अर्जुन. Arabic/Hebrew runs use Unicode bidirectional ordering; fontkit shaping positions preserve contextual letters and Indic marks.

Reproduce from the repository root in PowerShell:

```powershell
$env:WRITE_PDF_EVIDENCE = '1'
node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/esign/pdf.test.ts tests/lease-create/lease-create.test.ts
Remove-Item Env:WRITE_PDF_EVIDENCE
python docs/leases/pdf-evidence/inspect_pdfs.py
```

The inspection script requires PyMuPDF and pypdf. Poppler was unavailable in this Windows runtime, so PyMuPDF supplied the independent raster renderer. PNG contact sheets, page renders, extracted text and sample PDFs remain local evidence rather than application assets.

## Font provenance and delivery

Server deployments must include every `public/fonts/*.ttf` file. Files are read from the application working directory and cached. The renderer embeds the regular, bold and handwriting fonts, and any other script a document uses. Full static embedding intentionally avoids the missing composite glyphs observed with fontkit CJK subsets; a CJK sample is approximately 6.9 MB, below the application’s 25 MB file limit. Other language samples are smaller.

The regular, Arabic, Hebrew and Devanagari font files come from the [Noto font repository](https://github.com/notofonts/noto-fonts/tree/main/hinted/ttf), under the bundled `NotoSans-LICENSE.txt` (SIL Open Font License). The Chinese font comes from [Google Fonts Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc), under `NotoSansSC-LICENSE.txt`. The downloaded variable Chinese TrueType font was instantiated at weight 400 using fonttools 4.67.0, then saved as the bundled static `NotoSansSC-Regular.ttf`. Temporary font-conversion tools and the variable download were removed.

NotoSans-Bold.ttf is the static bold in the npm package `@expo-google-fonts/noto-sans` 0.4.2, which repackages Google Fonts, under `NotoSans-Bold-LICENSE.txt`. DancingScript-Medium.ttf is the unmodified static build from the [Dancing Script repository](https://github.com/googlefonts/DancingScript/tree/master/fonts/ttf), under `DancingScript-LICENSE.txt` (SIL Open Font License).

| Bundled file                   | SHA-256                                                          |
| ------------------------------ | ---------------------------------------------------------------- |
| NotoSans-Regular.ttf           | b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5 |
| NotoSans-Bold.ttf              | 13a813c49624ae3ba3c5c6e72c5ebffc4b9e1e6ea32f421c04069b037c6ad431 |
| DancingScript-Medium.ttf       | 86b754e8c910ffbe6ab3cab6f2bc6921f05869444d9da49c12168f37e2cd0a0e |
| NotoSansSC-Regular.ttf         | b036909224de210191dfd35d866c0e0b495254a0e41fd7c6698a85e1eda3b2b5 |
| NotoSansArabic-Regular.ttf     | ceea25b464a656dc3b26849bab9356740401af62aedf1bfa8b7f0d9b75925b1b |
| NotoSansHebrew-Regular.ttf     | a7fa16fffb27bedb060a0866267c29e9859aeb9c21cc33f5b3aaf6eb062eca85 |
| NotoSansDevanagari-Regular.ttf | 385e78e6359a9d88a0f243d53b1209d7548361ba2194e2b9ec779bcaa7e8949d |

Coverage is finite. `assertArchivableText` explicitly rejects an unavailable Unicode codepoint before signing when called by the signing service; the renderer independently rejects it during archival. Unsupported scripts require an appropriate additional font and rendering check. No missing character is silently replaced or represented as successful archival.
