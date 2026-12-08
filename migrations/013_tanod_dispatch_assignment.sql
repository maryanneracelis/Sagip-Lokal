-- Track a specific available Tanod against a Tanod Patrol dispatch.
-- Run after the Dispatcher schema has created public.tanods and dispatches.
ALTER TABLE public.dispatches
    ADD COLUMN IF NOT EXISTS assigned_tanod_id bigint
    REFERENCES public.tanods(id);
