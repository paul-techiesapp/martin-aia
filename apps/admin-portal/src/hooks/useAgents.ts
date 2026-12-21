import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { readEdgeFunctionError, fetchAllRows } from '@agent-system/shared-ui';
import { supabase } from '../lib/supabase';
import type { Agent, AgentWithTier } from '@agent-system/shared-types';

/**
 * Admin agent roster. By default only top-level units + unit managers (the
 * "Units" view); pass `allAgents` to include every agent at every level, e.g.
 * to find and delete a resigned agent inside a unit.
 */
export function useAgents(allAgents = false) {
  return useQuery({
    queryKey: ['agents', allAgents ? 'all' : 'units'],
    queryFn: async () => {
      // Paged: agents is a table that grows per transaction; even the narrowed
      // units view is not bounded under PostgREST's 1000-row page cap.
      return fetchAllRows<AgentWithTier>(
        (from, to) => {
          let query = supabase
            .from('agents')
            .select(`
              *,
              tier:tiers(*)
            `);
          if (!allAgents) query = query.or('parent_agent_id.is.null,is_unit_manager.eq.true');
          return query
            .order('name', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to) as unknown as PromiseLike<{
            data: AgentWithTier[] | null;
            error: { message: string } | null;
          }>;
        },
        { label: 'admin agents' },
      );
    },
  });
}

export function useAgent(id: string) {
  return useQuery({
    queryKey: ['agents', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('agents')
        .select(`
          *,
          tier:tiers(*)
        `)
        .eq('id', id)
        .single();

      if (error) throw error;
      return data as AgentWithTier;
    },
    enabled: !!id,
  });
}

export interface CreateAgentInput {
  name: string;
  email: string;
  phone: string;
  nric?: string;
  agent_code: string;
  unit_name: string;
  tier_id: string;
  status: Agent['status'];
  is_unit_manager: boolean;
  parent_agent_id?: string | null;
  password: string;
}

export class CreateAgentError extends Error {
  field?: keyof CreateAgentInput;
  constructor(message: string, field?: keyof CreateAgentInput) {
    super(message);
    this.name = 'CreateAgentError';
    this.field = field;
  }
}

export function useCreateAgent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateAgentInput) => {
      const response = await supabase.functions.invoke('create-agent', {
        body: input,
      });

      // On a non-2xx, invoke() leaves data null and the function's `{ error, field }`
      // body unread on the error — readEdgeFunctionError is what surfaces it.
      if (response.error) {
        const { message, field } = await readEdgeFunctionError(
          response.error,
          'Failed to create unit',
        );
        throw new CreateAgentError(message, field as keyof CreateAgentInput | undefined);
      }
      if (response.data?.error) {
        throw new CreateAgentError(response.data.error, response.data.field);
      }
      return response.data.agent as Agent;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}

export function useUpdateAgent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: Partial<Agent> & { id: string }) => {
      // Via the edge function, not a table update: an email change must also
      // change the login email in auth.users, which the browser cannot write.
      const response = await supabase.functions.invoke('update-agent', {
        body: input,
      });

      if (response.error) {
        const { message, field } = await readEdgeFunctionError(
          response.error,
          'Failed to update unit',
        );
        throw new CreateAgentError(message, field as keyof CreateAgentInput | undefined);
      }
      if (response.data?.error) {
        throw new CreateAgentError(response.data.error, response.data.field);
      }
      return response.data.agent as Agent;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: ['agents', data.id] });
    },
  });
}

export function useDeleteAgent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      // Delete via the edge function so the underlying auth.users records are removed
      // too (agent + its sub-agents + their partners). A direct table delete would
      // leave orphaned auth users and keep their emails reserved, blocking re-creation.
      const response = await supabase.functions.invoke('delete-agent', {
        body: { agent_id: id },
      });

      if (response.error) {
        const { message } = await readEdgeFunctionError(response.error, 'Failed to delete unit');
        throw new Error(message);
      }
      if (response.data?.error) {
        throw new Error(response.data.error);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}
