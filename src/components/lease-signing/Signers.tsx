import { Glyph } from '@/components/lease-document/icons';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { MailNote } from '@/components/mail/MailNote';
import { Avatar } from '@/components/ui/Badge';
import { signingAs } from '@/lib/esign/signers';
import type { EsignSigner } from '@/lib/esign/types';
import type { MailStatus } from '@/lib/mail/status';
import { initials } from '@/lib/properties/format';
import styles from './signing.module.css';

export type SignerRow = {
  key: string;
  name: string;
  /** What their signature stands for: "Tenant", "Landlord". */
  role: string;
  /** What they typed to sign. */
  signature?: string | null;
  signedAt?: string | null;
  you?: boolean;
  /** The last email that asked them to sign. */
  mail?: MailStatus | null;
};

export const signerRows = (
  signers: EsignSigner[],
  { landlord, mine }: { landlord?: string | null; mine?: string | null } = {},
): SignerRow[] =>
  signers.map((signer, index) => ({
    key: signer.id ?? String(index),
    name: signer.name,
    role: signingAs(signer.role, signer.name, landlord),
    signature: signer.signature,
    signedAt: signer.signedAt,
    you: Boolean(mine) && signer.id === mine,
  }));

/** Who signs, and who already has. */
export function Signers({ signers }: { signers: SignerRow[] }) {
  return (
    <ul className={styles.signers} aria-label="Signers">
      {signers.map((signer) => (
        <li key={signer.key} data-signed={signer.signedAt ? '' : undefined}>
          <span className={styles.face} aria-hidden="true">
            <Avatar initials={initials(signer.name)} />
            {signer.signedAt && <Glyph name="check" />}
          </span>
          <span className={styles.signer}>
            <strong>
              {signer.name}
              {signer.you && ' (you)'}
            </strong>
            <span>{signer.role}</span>
          </span>
          <span className={styles.signerState}>
            {signer.signedAt ? (
              <LocalTime value={signer.signedAt} dateOnly />
            ) : signer.mail ? (
              <MailNote mail={signer.mail} name={signer.name} />
            ) : (
              'Waiting'
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
