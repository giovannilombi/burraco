import { setPrefs, usePrefs } from './prefs';
import { PushSetting } from './Notifiche';
import { Seg, Toggle } from './ui';

export function SettingsForm() {
  const p = usePrefs();
  return (
    <div class="settings">
      <Seg label="Tema del tavolo" value={p.theme} onChange={(theme) => setPrefs({ theme })} options={[['verde', 'Panno verde'], ['notte', 'Notte'], ['chiaro', 'Chiaro']]} />
      <Toggle on={p.four} set={(four) => setPrefs({ four })}>Quattro colori per i semi</Toggle>
      <Toggle on={p.sound} set={(sound) => setPrefs({ sound })}>Suoni</Toggle>
      <Toggle on={p.haptic} set={(haptic) => setPrefs({ haptic })}>Vibrazione</Toggle>
      <PushSetting />
    </div>
  );
}

export const Rules = () => (
  <div class="rules">
    <h3>Come si gioca</h3>
    <p>Undici carte a testa e due pozzetti da undici. A ogni turno peschi dal tallone oppure raccogli tutti gli scarti, cali o attacchi le combinazioni che vuoi e scarti una carta. Se raccogli un solo scarto, non puoi riscartarlo subito.</p>
    <h3>Combinazioni</h3>
    <p>Almeno tre carte: in scala dello stesso seme, oppure dello stesso valore. È ammessa una sola matta (jolly o pinella). La pinella può anche valere come 2 naturale nel suo seme. L’asso sta sotto il 2 o sopra il K.</p>
    <h3>Burraco, da sette carte in su</h3>
    <table class="scores"><tbody>
      <tr><td>Puro: nessuna matta</td><td>200</td></tr>
      <tr><td>Semipuro: matta in cima o in fondo alla scala, o tra carte uguali</td><td>150</td></tr>
      <tr><td>Sporco: matta in mezzo alla scala</td><td>100</td></tr>
    </tbody></table>
    <h3>Pozzetto e chiusura</h3>
    <p>Finite le carte in mano prendi il pozzetto: se le hai calate tutte continui subito, se hai scartato l’ultima lo giochi dal turno dopo. Per chiudere servono il pozzetto e almeno un burraco. Puoi chiudere calando o attaccando l’ultima carta, oppure scartandola se non è una matta. La mano finisce anche quando nel tallone restano due carte.</p>
    <h3>In quattro, a coppie</h3>
    <p>Giochi con chi ti siede di fronte: combinazioni, burrachi e pozzetto sono in comune, le carte in mano restano nascoste anche al compagno. I pozzetti sono due, uno per coppia. Basta che chiuda uno dei due, e le carte rimaste in mano a entrambi si sottraggono. Suggerire non è permesso.</p>
    <h3>In tre, ognuno per sé</h3>
    <p>Tre pozzetti da undici, uno a testa. Ognuno segna i propri punti.</p>
    <h3>In tre, con alleanza</h3>
    <p>I pozzetti sono due, da diciotto e da undici. Chi finisce per primo le carte prende quello da diciotto e da lì gioca da solo. Gli altri due si alleano: uniscono quello che hanno a terra e si dividono il pozzetto da undici.</p>
    <p>A fine mano chi è solo segna tutti i suoi punti. Chi è in coppia ne segna metà a testa, arrotondata per eccesso al multiplo di cinque. Se nessuno prende il pozzetto non c’è alleanza e ognuno segna i propri.</p>
    <p>Chi crea la partita può scegliere il finale tutti contro tutti: quando qualcuno è a 505 punti dal traguardo si gioca ognuno per sé, con tre pozzetti da undici.</p>
    <h3>Ripensamenti</h3>
    <p>Finché non scarti puoi riprendere in mano le carte messe a terra in questo turno: hanno il bordo verde, basta toccarle. Se senza quella carta la combinazione non è più valida, tornano in mano tutte quelle che ci hai messo nel turno. Dopo aver preso il pozzetto, quelle calate prima restano a terra. L’avversario vede tutto.</p>
    <h3>Punti</h3>
    <table class="scores"><tbody>
      <tr><td>Jolly</td><td>30</td></tr><tr><td>Pinella</td><td>20</td></tr><tr><td>Asso</td><td>15</td></tr>
      <tr><td>Da 8 a K</td><td>10</td></tr><tr><td>Da 3 a 7</td><td>5</td></tr>
      <tr><td>Chiusura</td><td>100</td></tr><tr><td>Pozzetto non preso</td><td>−100</td></tr>
      <tr><td>Carte rimaste in mano</td><td>si sottraggono</td></tr>
    </tbody></table>
    <h3>Gesti</h3>
    <p>Tocca le carte per sceglierle, trascinale per spostarle, calarle o scartarle. Tieni premuta una carta (o usa il tasto destro) per segnarla come scarto: lo vedi solo tu. Tocca gli scarti quando non puoi raccoglierli per vederli aperti.</p>
  </div>
);
