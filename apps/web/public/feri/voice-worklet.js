/**
 * Dedicated AudioWorkletProcessor for OvertChat Feri Live Voice.
 * Runs off the UI main thread so React streaming and 3D avatar rendering
 * never cause microphone dropouts or audio stuttering.
 */
class FeriVoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._bufferSize = 2048;
    this._buffer = new Float32Array(this._bufferSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    let idx = 0;
    while (idx < channel.length) {
      const space = this._bufferSize - this._offset;
      const take = Math.min(space, channel.length - idx);
      this._buffer.set(channel.subarray(idx, idx + take), this._offset);
      this._offset += take;
      idx += take;

      if (this._offset >= this._bufferSize) {
        let sum = 0;
        for (let i = 0; i < this._bufferSize; i++) {
          const s = this._buffer[i];
          sum += s * s;
        }
        const rms = Math.sqrt(sum / this._bufferSize);
        const out = this._buffer;
        this._buffer = new Float32Array(this._bufferSize);
        this._offset = 0;
        this.port.postMessage({ chunk: out, rms }, [out.buffer]);
      }
    }
    return true;
  }
}

registerProcessor("feri-voice-capture", FeriVoiceCaptureProcessor);
