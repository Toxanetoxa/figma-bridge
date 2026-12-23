// Example script for `figma-bridge file examples/basic-frame.js`
const frame = figma.createFrame();
frame.name = "Hello from Figma Bridge";
frame.resize(480, 240);
frame.fills = [{ type: "SOLID", color: { r: 0.07, g: 0.07, b: 0.09 } }];
frame.cornerRadius = 20;

const text = figma.createText();
await figma.loadFontAsync({ family: "Inter", style: "Bold" });
text.fontName = { family: "Inter", style: "Bold" };
text.fontSize = 28;
text.characters = "Hello, Figma!";
text.fills = [{ type: "SOLID", color: { r: 0.96, g: 0.44, b: 0.33 } }];
text.x = 32;
text.y = 96;
frame.appendChild(text);

figma.currentPage.appendChild(frame);
figma.viewport.scrollAndZoomIntoView([frame]);
return { id: frame.id, name: frame.name };
