// Nové hlášky hlasatele pro verzi 2 (soubory assets/audio/voice_<id>_<n>.mp3).
// Zvlášť od `CalloutId` (lib/callouts.ts), protože se nevyvolávají odvozením z přechodů stavu,
// ale přímo událostmi hry: `sound.voice('charge_earned')`.
export const VOICE_IDS = [
  'charge_earned', // „Má dělovou kouli! Schovejte se!“
  'sabotage_hit', // „Přímý zásah!“
  'shield_block', // „Odraženo! Štít drží!“
  'mirror_reflect', // „Zrcadlo! Koule letí zpátky!“
  'team_mode', // „Hrajeme v posádkách!“
  'solo_mode', // „Každý sám za sebe!“
  'team_lead', // „Posádka se ujímá vedení!“
  'captain_order', // „Kapitán vydal rozkaz!“
  'double_points', // „Dvojnásobné body! Zlato teče proudem!“
  'kraken', // „Kraken se probudil!“
  'winner', // „Máme nového krále moří!“
  'rules_intro', // „Poslouchejte, suchozemské krysy! Tohle jsou pravidla plavby.“
  'punishment_start', // „Na prkno s ním!“
  'close_call', // „To bylo o fous!“
  'casino_spin', // „Roztočte kolo štěstí!“
  'casino_jackpot', // „Jackpot! Truhla přetéká!“
  'casino_bust', // „Žralok ukousl kus kořisti!“
  'twist_announce', // „Bouře na obzoru! Něco se mění!“
  'twist_gold_rain', // Zlatý déšť
  'twist_reverse_helm', // Otočené kormidlo
  'twist_bottle', // Láhev se vzkazem
  'twist_mutiny', // Vzpoura na palubě
  'twist_treasure_map', // Mapa pokladu
  'twist_lightning', // Bleskové kolo
  'twist_fog', // Mlha nad mořem
  'twist_ghost', // Duch lodi
  'task_read', // „Čtěte pozorně, suchozemské krysy!“
  'rescue_success', // „Záchrana z prkna! Tisíc bodů!“
  'target_pick', // „Vyber si cíl, kanonýre!“
  'order_question', // „Seřaďte to, námořníci!“
] as const;

export type VoiceId = (typeof VOICE_IDS)[number];
