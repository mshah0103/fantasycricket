import { Card } from '@/components/card';
import { Flash } from '@/components/flash';
import { POSITIONS } from '@/lib/format';
import { linkPlayerAction, setActiveAction, setPositionAction } from '../../actions';

const input = 'rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950';
const subtle = 'rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700';

export function PlayerAdmin(props: {
  playerId: number; position: string | null; overridden: boolean; manual: boolean; linked: boolean; active: boolean; inPool: boolean;
  flash: { ok?: string; error?: string };
}) {
  return (
    <Card title="Commissioner">
      <Flash {...props.flash} />
      <form action={setPositionAction} className="mt-2 flex gap-2">
        <input type="hidden" name="playerId" value={props.playerId} />
        <select name="position" defaultValue={props.overridden ? (props.position ?? '') : ''} className={`${input} flex-1`}>
          <option value="">Sportmonks mapping</option>
          {POSITIONS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <button className={subtle}>Set position</button>
      </form>
      <form action={setActiveAction} className="mt-2">
        <input type="hidden" name="playerId" value={props.playerId} />
        <input type="hidden" name="active" value={props.active ? '0' : '1'} />
        <button className={subtle}>{props.active ? 'Deactivate for this season' : props.inPool ? 'Reactivate' : 'Add to this season’s pool'}</button>
      </form>
      {props.manual && !props.linked && (
        <form action={linkPlayerAction} className="mt-2 flex gap-2">
          <input type="hidden" name="playerId" value={props.playerId} />
          <input name="sportmonksId" inputMode="numeric" placeholder="Sportmonks player id" className={`${input} flex-1`} />
          <button className={subtle}>Link</button>
        </form>
      )}
    </Card>
  );
}
