'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import people from '@/app/(manager)/tenants/tenants.module.css';
import { EmptyState } from '@/components/RouteStates';
import { Question } from '@/components/look/Question';
import { useEntry } from '@/components/look/useEntry';
import { EntryDialog } from '@/components/returns/EntryDialog';
import {
  Avatar,
  Card,
  Dots,
  EmailLink,
  Field,
  Input,
  RowMenu,
  SearchInput,
  Select,
  Table,
  useToast,
} from '@/components/ui';
import { useChanged } from '@/components/ui/changed';
import type { VendorProblems, VendorRow } from '@/lib/maintenance/vendors';
import { callTo } from '@/lib/phone';
import { initials } from '@/lib/properties/format';
import { deleteVendorAction, mergeVendorAction, saveVendorAction } from './actions';
import styles from './vendors.module.css';

/** More than this and the list needs a search. */
const MANY = 8;
const MAX = 80;

function matching(vendors: VendorRow[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return vendors.filter(({ name, trade, phone, email }) => {
    const text = [name, trade, phone, email].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Who does the repairs, and how to reach them. */
export function VendorList({
  vendors,
  adding,
}: {
  vendors: VendorRow[];
  /** Opens the form for a new one. */
  adding: boolean;
}) {
  const [open, setOpen] = useState(adding);
  const [query, setQuery] = useState('');
  // The page's own button leads to this address while the page is open.
  useChanged(adding, (asked) => asked && setOpen(true));
  const isLong = vendors.length > MANY;
  // Once the search is gone, nothing it hid can stay hidden.
  const found = isLong ? matching(vendors, query) : vendors;
  return (
    <>
      {isLong && (
        <div className={styles.search}>
          <SearchInput
            placeholder="Search vendors"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      {/* The focus stays here when a row goes. */}
      <div data-vendors tabIndex={-1}>
        {!vendors.length ? (
          <EmptyState
            title="No vendors yet"
            action="Add vendor"
            href="/maintenance/vendors?add=1"
          />
        ) : !found.length ? (
          <EmptyState title="No matches" />
        ) : (
          <Card flush>
            <Table mobile="cards" className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Vendor</th>
                  <th scope="col">Contact</th>
                  <th scope="col">Repairs</th>
                  <th scope="col" className="end">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {found.map((vendor) => (
                  <Row key={vendor.id} vendor={vendor} vendors={vendors} />
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </div>
      {open && <VendorDialog onClose={() => setOpen(false)} />}
    </>
  );
}

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function Row({ vendor, vendors }: { vendor: VendorRow; vendors: VendorRow[] }) {
  const { name, trade, phone, email, open, done } = vendor;
  const work = [open > 0 && `${open} open`, done > 0 && `${done} done`].filter(Boolean);
  const reach = [
    phone && (
      <a key="phone" href={callTo(phone)}>
        {phone}
      </a>
    ),
    email && <EmailLink key="email" address={email} />,
  ].filter(Boolean);
  return (
    <tr>
      <th scope="row" data-cell="title">
        <div className={people.person}>
          <span aria-hidden="true">
            <Avatar initials={initials(name)} />
          </span>
          <span>
            <strong>{name}</strong>
            {trade && <small>{trade}</small>}
          </span>
        </div>
      </th>
      <td data-cell={reach.length ? 'sub' : 'hide'}>
        {reach.length ? <Dots lines items={reach} /> : <span className={people.muted}>None</span>}
      </td>
      <td data-cell={work.length ? 'sub' : 'hide'}>
        {work.length ? <Dots items={work} /> : <span className={people.muted}>None</span>}
      </td>
      <td data-cell="actions" className="end">
        <VendorMenu vendor={vendor} others={vendors.filter(({ id }) => id !== vendor.id)} />
      </td>
    </tr>
  );
}

type Act = 'edit' | 'merge' | 'delete';

function VendorMenu({ vendor, others }: { vendor: VendorRow; others: VendorRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [act, setAct] = useState<Act | null>(null);
  const { id, name, repairs } = vendor;
  const close = () => setAct(null);
  /** After it has left the list, together with its menu. */
  const gone = (message: string) => {
    flushSync(close);
    document.activeElement?.closest<HTMLElement>('[data-vendors]')?.focus({ preventScroll: true });
    toast.success(message);
    router.refresh();
  };
  const dialogs: Record<Act, () => ReactNode> = {
    edit: () => <VendorDialog vendor={vendor} onClose={close} />,
    merge: () => <MergeDialog vendor={vendor} others={others} close={close} done={gone} />,
    delete: () => (
      <Question
        ending={{
          label: 'Delete',
          title: `Delete ${name}?`,
          confirm: 'Delete vendor',
          pending: 'Deleting…',
          done: `${name} deleted`,
          failed: 'The vendor could not be deleted. Try again.',
        }}
        run={() => deleteVendorAction(id)}
        close={close}
        done={gone}
      >
        {repairs ? `The name stays on ${counted(repairs, 'repair')}.` : 'This can’t be undone.'}
      </Question>
    ),
  };
  return (
    <>
      <RowMenu label={`Actions for ${name}`} closes>
        <button type="button" onClick={() => setAct('edit')}>
          Edit
        </button>
        {others.length > 0 && (
          <button type="button" onClick={() => setAct('merge')}>
            Merge
          </button>
        )}
        <button type="button" className="danger" onClick={() => setAct('delete')}>
          Delete
        </button>
      </RowMenu>
      {act && createPortal(dialogs[act](), document.body)}
    </>
  );
}

function VendorDialog({ vendor, onClose }: { vendor?: VendorRow; onClose: () => void }) {
  return (
    <EntryDialog<VendorProblems>
      noun="vendor"
      id={vendor?.id ?? null}
      request="add"
      size="sm"
      onSave={saveVendorAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <Field label="Name" error={problems.name}>
            <Input
              name="name"
              defaultValue={vendor?.name}
              maxLength={MAX}
              autoComplete="off"
              required
            />
          </Field>
          <Field label="Trade" optional error={problems.trade}>
            <Input
              name="trade"
              defaultValue={vendor?.trade ?? ''}
              maxLength={MAX}
              autoComplete="off"
              placeholder="e.g. Plumbing"
            />
          </Field>
          <Field label="Phone" optional error={problems.phone}>
            <Input name="phone" type="tel" defaultValue={vendor?.phone ?? ''} autoComplete="off" />
          </Field>
          <Field label="Email" optional error={problems.email}>
            <Input
              name="email"
              type="email"
              defaultValue={vendor?.email ?? ''}
              autoComplete="off"
            />
          </Field>
        </>
      )}
    </EntryDialog>
  );
}

/** Makes one of a vendor who is on the list twice. */
function MergeDialog({
  vendor: { id, name, repairs },
  others,
  close,
  done,
}: {
  vendor: VendorRow;
  others: VendorRow[];
  close: () => void;
  done: (message: string) => void;
}) {
  const { save, ...entry } = useEntry<VendorProblems>({
    noun: 'vendor',
    id,
    onSave: (_, data) => mergeVendorAction(id, data),
    onSaved: (data) => {
      const into = others.find((other) => other.id === data.get('into'));
      done(`${name} merged into ${into?.name}`);
    },
  });
  return (
    <SaveDialog
      title={`Merge ${name}`}
      description={
        repairs
          ? `${counted(repairs, 'repair')} will go to the other vendor. This can’t be undone.`
          : 'This can’t be undone.'
      }
      size="sm"
      verb="Merge"
      entry={entry}
      save={save}
      close={close}
    >
      <Field label="Into" error={entry.problems.into}>
        <Select name="into" defaultValue="" required>
          <option value="" disabled>
            Choose a vendor
          </option>
          {others.map((other) => (
            <option key={other.id} value={other.id}>
              {other.name}
            </option>
          ))}
        </Select>
      </Field>
    </SaveDialog>
  );
}
