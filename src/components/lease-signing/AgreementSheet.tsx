import { LeaseOpening } from '@/components/lease-document/LeaseSheet';
import {
  Facts,
  Sheet,
  SheetSection,
  SignatureLines,
  TermsView,
  type SheetSigner,
} from '@/components/lease-document/Sheet';
import type { AgreementDocument } from '@/lib/esign/agreement-document';
import { FileLinks } from './FileLinks';
import styles from './signing.module.css';

/** The lease as it was sent. Everything here comes from the frozen copy, never a live template. */
export function AgreementSheet({
  document,
  signers,
}: {
  document: AgreementDocument;
  signers: SheetSigner[];
}) {
  const { summary, details, terms, addendums } = document;
  return (
    <Sheet>
      <LeaseOpening summary={summary} />
      {details.length > 0 && (
        <SheetSection title="Details">
          <Facts items={details.map(({ label, value }) => [label, value])} />
        </SheetSection>
      )}
      <TermsView terms={terms} />
      {addendums.length > 0 && (
        <SheetSection title="Addendums">
          <ul className={styles.files}>
            {addendums.map((file) => (
              <li key={file.id}>
                <span>{file.name}</span>
                <FileLinks {...file} />
              </li>
            ))}
          </ul>
        </SheetSection>
      )}
      {signers.length > 0 && <SignatureLines signers={signers} />}
    </Sheet>
  );
}
