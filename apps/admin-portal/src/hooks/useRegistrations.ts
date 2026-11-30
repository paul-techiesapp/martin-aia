import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { withFormerAgent } from '../lib/formerAgent';
import type { Registration } from '@agent-system/shared-types';

export function useRegistrationsBySlot(slotId?: string) {
  return useQuery({
    queryKey: ['registrations', 'slot', slotId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('registrations')
        .select('*, agent:agents(name, agent_code)')
        .eq('slot_id', slotId!)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return (data as (Registration & { agent: { name: string; agent_code: string } | null })[]).map(withFormerAgent);
    },
    enabled: !!slotId,
  });
}

export function useRegistrationsByAgent(agentId?: string) {
  return useQuery({
    queryKey: ['registrations', 'agent', agentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('registrations')
        .select('*, slot:slots(start_at, end_at, campaign:campaigns(name))')
        .eq('agent_id', agentId!)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data;
    },
    enabled: !!agentId,
  });
}

export function useRegistrationStats() {
  return useQuery({
    queryKey: ['registration-stats'],
    queryFn: async () => {
      const { count: totalRegistrations, error: regError } = await supabase
        .from('registrations')
        .select('*', { count: 'exact', head: true });

      if (regError) throw regError;

      const { count: attendedCount, error: attendedError } = await supabase
        .from('registrations')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'attended');

      if (attendedError) throw attendedError;

      const { count: completedCount, error: completedError } = await supabase
        .from('registrations')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'completed');

      if (completedError) throw completedError;

      return {
        totalRegistrations: totalRegistrations || 0,
        attended: attendedCount || 0,
        completed: completedCount || 0,
      };
    },
  });
}

export function useRegistrationCountBySlot(slotId?: string) {
  return useQuery({
    queryKey: ['registration-count', slotId],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('registrations')
        .select('*', { count: 'exact', head: true })
        .eq('slot_id', slotId!);

      if (error) throw error;
      return count || 0;
    },
    enabled: !!slotId,
  });
}

export interface RegistrationEdit {
  invitee_name: string;
  invitee_nric: string | null;
  invitee_phone: string;
  invitee_email: string | null;
  invitee_occupation: string | null;
}

// Admin-only in-place edit of a registrant's details (e.g. adding a Dato/Datin
// title). Admin RLS ("Admin full access to registrations") permits the update.
export function useUpdateRegistration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...fields }: RegistrationEdit & { id: string }) => {
      const { error } = await supabase.from('registrations').update(fields).eq('id', id);
      if (error) {
        if (error.code === '23505') {
          const field = error.message.includes('phone') ? 'phone number' : 'NRIC';
          throw new Error(`Another registrant in this slot already uses that ${field}.`);
        }
        throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['registrations'] });
    },
  });
}

// Admin-only hard delete of a registration via the delete_registration RPC.
// Removes the registrant row (cascading to attendance / otp_codes / reward) so a
// tested or erroneous person's NRIC/phone is freed and they can register again.
export function useDeleteRegistration() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (registrationId: string) => {
      const { error } = await supabase.rpc('delete_registration', {
        p_registration_id: registrationId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['registrations'] });
      queryClient.invalidateQueries({ queryKey: ['registration-stats'] });
      queryClient.invalidateQueries({ queryKey: ['registration-count'] });
    },
  });
}
