-- La page publique de la facture affiche aussi la procédure de règlement : elle a besoin de l'échéance et du statut.
create or replace function public.crm_facture_lien_lire(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.crm_facture_liens; f public.crm_recouvrement_factures;
begin
  if auth.role() <> 'service_role' then raise exception 'Réservé au serveur'; end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then return null; end if;
  select * into l from public.crm_facture_liens where token = p_token and expire_at > now();
  if not found then return null; end if;
  select * into f from public.crm_recouvrement_factures where id = l.facture_id;
  if not found or f.statut = 'annulee' then return null; end if;
  update public.crm_facture_liens set vues = vues + 1, derniere_vue_at = now() where id = l.id;
  return jsonb_build_object('html', l.html, 'numero', f.numero, 'echeance', f.date_echeance, 'reste', f.montant_ttc - f.montant_regle, 'statut', f.statut);
end $$;
revoke all on function public.crm_facture_lien_lire(text) from public, anon, authenticated;
grant execute on function public.crm_facture_lien_lire(text) to service_role;
