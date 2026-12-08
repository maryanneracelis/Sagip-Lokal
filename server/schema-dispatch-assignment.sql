ALTER TABLE public.dispatches
ADD COLUMN IF NOT EXISTS assigned_dispatcher_id bigint
REFERENCES public.dispatchers(id);

ALTER TABLE public.dispatches
ADD COLUMN IF NOT EXISTS assigned_tanod_id bigint
REFERENCES public.tanods(id);
