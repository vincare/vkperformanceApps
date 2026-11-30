'use strict';

const previews = require('./previews');
const WIDTH = 76;

function draw(cv, width, top, bottom) {
    const height = bottom - top;
    if (width <= 0 || height <= 0) return;
    cv.gradientRect(0, top, width, height, [[0, '#16171b'], [0.55, '#121317'], [1, '#101115']]);

    const mid = top + height / 2 + bottom * 0.07;
    const car = previews.get('sidebar-car', 'small');
    if (car) cv.image(car.id, width / 2 - 18, mid - 13.5, 36, 27);

    const edge = width - 2;
    cv.quad([[edge - 8, mid - 54], [edge, mid - 47], [edge, mid + 47], [edge - 8, mid + 54]], '#848b96');
    cv.quad([[edge - 7, mid - 51], [edge - 2, mid - 46], [edge - 2, mid + 46], [edge - 7, mid + 51]], '#c7ccd3');
    cv.fillRect(edge - 6, mid - 46, 2, 92, '#e7e9ed');
    cv.fillRect(edge - 5, mid - 10, 2, 20, '#30343b');
}

module.exports = { WIDTH, draw };
