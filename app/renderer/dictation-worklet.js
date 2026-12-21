// Capture du micro : renvoie les blocs audio (mono) à la page. Rien d'autre ; aucun accès réseau.
class DictationCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) this.port.postMessage(channel.slice(0));
    return true;
  }
}
registerProcessor("dictation-capture", DictationCapture);
