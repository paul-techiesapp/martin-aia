import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useToast,
} from '@agent-system/shared-ui';
import type { Registration } from '@agent-system/shared-types';
import { useUpdateRegistration } from '../../hooks/useRegistrations';

type EditableRegistration = Pick<
  Registration,
  'id' | 'invitee_name' | 'invitee_nric' | 'invitee_phone' | 'invitee_email' | 'invitee_occupation'
>;

const toNullable = (v: string) => (v.trim() === '' ? null : v.trim());

export function EditRegistrationDialog({
  registration,
  onClose,
}: {
  registration: EditableRegistration | null;
  onClose: () => void;
}) {
  const updateRegistration = useUpdateRegistration();
  const { toast } = useToast();
  const [form, setForm] = useState({ name: '', nric: '', phone: '', email: '', occupation: '' });

  useEffect(() => {
    if (registration) {
      setForm({
        name: registration.invitee_name ?? '',
        nric: registration.invitee_nric ?? '',
        phone: registration.invitee_phone ?? '',
        email: registration.invitee_email ?? '',
        occupation: registration.invitee_occupation ?? '',
      });
    }
  }, [registration]);

  const canSave = form.name.trim() !== '' && form.phone.trim() !== '' && !updateRegistration.isPending;

  const handleSave = async () => {
    if (!registration || !canSave) return;
    try {
      await updateRegistration.mutateAsync({
        id: registration.id,
        invitee_name: form.name.trim(),
        invitee_nric: toNullable(form.nric),
        invitee_phone: form.phone.trim(),
        invitee_email: toNullable(form.email),
        invitee_occupation: toNullable(form.occupation),
      });
      toast({ title: 'Registration updated', description: `${form.name.trim()}'s details have been saved.` });
      onClose();
    } catch (err: any) {
      toast({ title: 'Failed to update', description: err.message, variant: 'error' });
    }
  };

  const field = (key: keyof typeof form, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`edit-reg-${key}`}>{label}</Label>
      <Input
        id={`edit-reg-${key}`}
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        {...props}
      />
    </div>
  );

  return (
    <Dialog open={!!registration} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit registration</DialogTitle>
          <DialogDescription>
            Correct the registrant's details, e.g. add a title such as Dato or Datin. Check-in status, attendance and
            rewards are not affected.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {field('name', 'Full name *')}
          {field('nric', 'NRIC')}
          {field('phone', 'Phone *', { type: 'tel' })}
          {field('email', 'Email', { type: 'email' })}
          {field('occupation', 'Occupation')}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={!canSave}>
            {updateRegistration.isPending ? 'Saving…' : 'Save changes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
