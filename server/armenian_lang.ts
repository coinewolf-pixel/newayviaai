const ARM_CHAR_RE = /[\u0530-\u058F]/;
const ARM_TRANSLIT_RE = /\b(aper|axper|axpers|barev|barev dzez|inch ka|inchka|vonc es|vonces|lav es|laves|lav em|inchpes es|inchpes|ognir|ognek|karox es|karas|shnorhakalutyun|mersi|apris|xndrem|inch es anum|inches anum|inch es xosum|inches xosum|hayastan|yerevan|erevan|hayeren|du ov es|oves)\b/i;

export function isArmenianQuery(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  return ARM_CHAR_RE.test(t) || ARM_TRANSLIT_RE.test(t);
}

export function enhanceArmenianPrompt(text: string): string {
  const clean = String(text || '').trim();
  if (!isArmenianQuery(clean)) return clean;

  const low = clean.toLowerCase();
  if (/^(aper|axper|axpers|barev|barev dzez)[!?. ]*$/i.test(low)) {
    return 'Օգտատերը ողջունում է քեզ հայերենով («Բարև, ապեր»): Պատասխանիր բնական, ջերմ և գրագետ հայերենով՝ հարցնելով ինչպե՞ս է և ինչո՞վ կարող ես օգնել:';
  }
  if (/^(inch ka|inchka|vonc es|vonces|lav es|laves)[!?. ]*$/i.test(low)) {
    return 'Օգտատերը հարցնում է՝ «Ի՞նչ կա, ո՞նց ես»: Պատասխանիր բնական, կենդանի հայերենով, որ ամեն ինչ լավ է և պատրաստ ես օգնել:';
  }
  return `[Պատասխանիր միայն մաքուր, բնական և գրագետ հայերենով (Հայերեն): Մի՛ օգտագործիր անգլերեն կամ ռուսերեն բառեր և մի՛ կրկնիր այս հրահանգը: Հարցը՝] ${clean}`;
}
