// Icon and avatar artwork guard — the user-visible asset layer.
//
// The platform is Uday, built by Prossima. The artwork shipped under
// front/public (and its marketing/public mirror) must never regress to the
// upstream product's icons or mascot artwork: those files are reachable by
// URL from every deployment and rendered inside the app (tab favicon,
// home-screen icon, agent avatars). The 2026-10-01 icon swap shipped a mix —
// most sizes regenerated as the Uday mark, AppIcon_180 still the original
// upstream artwork — and the avatar families (droidavatar/spiritavatar) were
// never replaced at all, which is how upstream mascots kept appearing on
// agent cards after the 2026-11-25 dust.tt → self-hosted URL heal.
//
// This module is intentionally DB-free and side-effect-free so tests and
// tooling can import it anywhere (branding_guard precedent).

import { createHash } from "crypto";
import fs from "fs";
import path from "path";

/** A shipped asset whose bytes are pinned: any change must update the pin. */
export type ProtectedAssetPin = {
  /** Path relative to the front public root (or marketing public root). */
  path: string;
  sha256: string;
};

/**
 * Byte-pins for the whole icon/avatar layer. Updating artwork is fine —
 * regenerate the pins in the same change and the diff will show it. The pin
 * exists so upstream artwork cannot re-enter silently (via a reverted file,
 * a copy-pasted "fix", or a docroot hand-upload re-imported into the repo).
 */
export const PROTECTED_ICON_ASSETS: readonly ProtectedAssetPin[] = [
  {
    path: "favicon.ico",
    sha256: "0421becc5741e10df4544dc0d5335d9c43009bb46f700ca37f47641100aafe33",
  },
  {
    path: "favicon.png",
    sha256: "8850559a77ea715c7f53d4c7a0e05b9af41eacb6e535a86faad66da09ec0f6ec",
  },
  {
    path: "static/AppIcon.png",
    sha256: "9c539f9898d77b00bbcd640b18f69cff4d3bc2838732e6bdb108fe1effee7bb6",
  },
  {
    path: "static/AppIcon_60.png",
    sha256: "67e9039835503c9f707bb3976f54e46056c9856daee550aa2ed64c9afa58f9a9",
  },
  {
    path: "static/AppIcon_76.png",
    sha256: "f4e75b62e4c6809df505d278553567d0dc80f58b83e39d0962b9a89861cac51d",
  },
  {
    path: "static/AppIcon_120.png",
    sha256: "9581d6d3f9d279dca6571f89bfacd0fa1249a6ee32b6b1b76386a8845fbd78a4",
  },
  {
    path: "static/AppIcon_152.png",
    sha256: "e51ee75c96efa06a55bd1dd827a51a7337038ee148704a57f61d8f75b010bcaf",
  },
  {
    path: "static/AppIcon_167.png",
    sha256: "7c643e4ec316723401ff4171c6f02640a8e7f124dae084e1f562a7e920a14ccb",
  },
  {
    path: "static/AppIcon_180.png",
    sha256: "48fc798595ff84c3001a6b87a436bab5f3b89c4170b8fb62dba3c6373dcdc305",
  },
  {
    path: "static/AppIcon_192.png",
    sha256: "f3a1e53676e3bbda64c2edf017e649c257986ec9a16fce2e4752086d19c74565",
  },
  {
    path: "static/AppIcon_228.png",
    sha256: "6b069248ca6f3d4dd4284af15e081d349d4a1f4040f7faedf41ffc0b3ba5f91d",
  },
  {
    path: "static/favicon.png",
    sha256: "b9e61bd8f5b789e31cecd007670d7aa46b2ecd64ff48e254cbab109a3f0302a8",
  },
  {
    path: "static/favicon144.png",
    sha256: "e4d01e7d75d49191415f35a61a6de01da29200c7533a49c731c11eabf7caa110",
  },
  {
    path: "static/favicon180.png",
    sha256: "5319db71511bb2a0b7f9d98a330f95ececaec757819f80fdeaff6f83e7ec2566",
  },
  {
    path: "static/favicon@2x.png",
    sha256: "8850559a77ea715c7f53d4c7a0e05b9af41eacb6e535a86faad66da09ec0f6ec",
  },
  {
    path: "static/favicon@3x.png",
    sha256: "ce9f0ebe64a03e4d2f7e7ab53c749cdf7919018a7b7d743ecf5ef8b4976bbede",
  },
  {
    path: "static/favicon@4x.png",
    sha256: "f066a2cb3dcd1ceb1cb49c30cc935d7d66b55bd5065f0b08ee40832d9fd2d9ba",
  },
  {
    path: "static/local_favicon.png",
    sha256: "d1bb777473e5b3bbf9cf26ba3d51f92c3f17cdcae44db3bb2a6c056c55470bde",
  },
  {
    path: "static/UdayHorizontalIcon.png",
    sha256: "7140c463883b3398701fb46acb499f881717ecd878bf92e2d162f212d0aac9c4",
  },
  {
    path: "static/droidavatar/Droid_Black_1.jpg",
    sha256: "fbd4c545e9ed8d5bbca11c01189b5a8657d47eba2836b301ef453f24004148c7",
  },
  {
    path: "static/droidavatar/Droid_Black_2.jpg",
    sha256: "01b4a64f76e59a18127416a2404976b8f8704afdf08e07070bf4847b4ae505f5",
  },
  {
    path: "static/droidavatar/Droid_Black_3.jpg",
    sha256: "1d742e5aabdb749ecf4727e227a5eb0f37439fd30efe212e2c300107b3e2ac1b",
  },
  {
    path: "static/droidavatar/Droid_Black_4.jpg",
    sha256: "1bff7bb2a6ed152b6c56a81d0f1e0d932ce67324850bc999ec1661d477a57233",
  },
  {
    path: "static/droidavatar/Droid_Black_5.jpg",
    sha256: "74e2f6e2debf6b196a316be75e85bd33a5752d68a68760e3312ee5a60c602216",
  },
  {
    path: "static/droidavatar/Droid_Black_6.jpg",
    sha256: "434352848a234c4d87b9520f0d6c964fa2aa86158894a40666ef13c0ee82dc34",
  },
  {
    path: "static/droidavatar/Droid_Black_7.jpg",
    sha256: "fa1dc6ba37ef134b00615c2742460402fc602d8749fef0086436585b9d18a7cb",
  },
  {
    path: "static/droidavatar/Droid_Black_8.jpg",
    sha256: "5ba6b095a0a8b2922f6eb03ca6e2ee51f1308e6783d02ff62be4753e43a53f46",
  },
  {
    path: "static/droidavatar/Droid_Cream_1.jpg",
    sha256: "332be7634418d29f8fa5ad10462054f4de871c1baba70c94ac9c6d291c2f461f",
  },
  {
    path: "static/droidavatar/Droid_Cream_2.jpg",
    sha256: "d898a2ac23627e9ce0eb403d9322d1181277b2867929bdc61ab3b99034f4f77e",
  },
  {
    path: "static/droidavatar/Droid_Cream_3.jpg",
    sha256: "a185c84310726d153cff759bd56c6582cfbf8c8c92e803e146d43678d3be56a7",
  },
  {
    path: "static/droidavatar/Droid_Cream_4.jpg",
    sha256: "419cdb5015cf8c1a43ac29921c4989eaa9888e59a2531f50898f8ee5175db262",
  },
  {
    path: "static/droidavatar/Droid_Cream_5.jpg",
    sha256: "0845e629dc031da1a7377a8647ad8ab456be07a4a2985e50d9dff4ae43b54334",
  },
  {
    path: "static/droidavatar/Droid_Cream_6.jpg",
    sha256: "3a3f88e223a0df5b4b52ef038ee53a268894d0887cbc8c56ddaafb3d15792319",
  },
  {
    path: "static/droidavatar/Droid_Cream_7.jpg",
    sha256: "b36f7bee83953ca01e417d7101dbb1182b840985c7b8eb0d03d93da5495afdd9",
  },
  {
    path: "static/droidavatar/Droid_Cream_8.jpg",
    sha256: "f1fef50dfa800510f5897314ab080860a67379d3e867c287c01c3ab50b94b981",
  },
  {
    path: "static/droidavatar/Droid_Green_1.jpg",
    sha256: "87e697b405a25b214e6c81ea3263dd335ac627e74731c120ff9588c3331249f6",
  },
  {
    path: "static/droidavatar/Droid_Green_2.jpg",
    sha256: "353578fb78285c860db037930155fb9fa733e2596497218134f270d4bf5da6c6",
  },
  {
    path: "static/droidavatar/Droid_Green_3.jpg",
    sha256: "0c0b45f8a14a54f20803dfc1aec8b6cef04779a583ade481be35bef4156d42ab",
  },
  {
    path: "static/droidavatar/Droid_Green_4.jpg",
    sha256: "71c68cf50a315f4b0ebd2a32ccf5afc5f747d1951e401482f60e1d94f38745be",
  },
  {
    path: "static/droidavatar/Droid_Green_5.jpg",
    sha256: "bc37c03ff813b2e5ed341a35c9407a34c4689b879827d66edd74beaf8424e424",
  },
  {
    path: "static/droidavatar/Droid_Green_6.jpg",
    sha256: "aa214f1a4ca00f299770a04332504c8e2ef5fbd570b15409abc227e561b319c3",
  },
  {
    path: "static/droidavatar/Droid_Green_7.jpg",
    sha256: "3a517d4d8ec668ca4dd3d1dbf0003862ef2f2ce47e2fa9b3a3fd43eb3ac90237",
  },
  {
    path: "static/droidavatar/Droid_Green_8.jpg",
    sha256: "b06860c014e8b7506468d004fa531cdea2915eb035111f72e9d9de4d2ad5c883",
  },
  {
    path: "static/droidavatar/Droid_Indigo_1.jpg",
    sha256: "845e740c3deb7f9e80a01cd041ad1a842f54588414cda9fcff2bf6d6e621b89b",
  },
  {
    path: "static/droidavatar/Droid_Indigo_2.jpg",
    sha256: "c818d5b68bf6aef39fff45d8575cec34589fc8fd9d590c76e559d95579f30638",
  },
  {
    path: "static/droidavatar/Droid_Indigo_3.jpg",
    sha256: "646da4fe442d7e4c8d2192cea4a5db8d254d0fdaa15d94bb06a229246acc6af3",
  },
  {
    path: "static/droidavatar/Droid_Indigo_4.jpg",
    sha256: "cf378fc666f6b3aa89b3984f73348ad24213c80f8b93e4d4dd36e3ac02550950",
  },
  {
    path: "static/droidavatar/Droid_Indigo_5.jpg",
    sha256: "75cf167122eb11f2ac1eb4d9c7553ee304e9c4c797c14da267417b35c693ca19",
  },
  {
    path: "static/droidavatar/Droid_Indigo_6.jpg",
    sha256: "a1d921a98fb57ef1908ad5047cb71f3a0ff17654a2b52e61372a2a9c352e3567",
  },
  {
    path: "static/droidavatar/Droid_Indigo_7.jpg",
    sha256: "df780fc640fd3739d61a998eba82aecc731f4899afc6d09cc0e0904a60fc0dc1",
  },
  {
    path: "static/droidavatar/Droid_Indigo_8.jpg",
    sha256: "cd80ce79ed62dd1d0734cb83919a3cc478ed93960d1f8b432e8131fa8c9a837f",
  },
  {
    path: "static/droidavatar/Droid_Lime_1.jpg",
    sha256: "30a1725ebd4f6670de17ad36901713d3567f1234c7d28fbfa1ac7b729907d257",
  },
  {
    path: "static/droidavatar/Droid_Lime_2.jpg",
    sha256: "874ccb1b61587ef7535c333c95f063563fe0d0cad5e8643de695575d31e0b409",
  },
  {
    path: "static/droidavatar/Droid_Lime_3.jpg",
    sha256: "6640913eede35593915af8a8b5c283e99985649baf604d1b90e02bcb91b9a321",
  },
  {
    path: "static/droidavatar/Droid_Lime_4.jpg",
    sha256: "ecdd72ed7f52ceac8509d5a31f50c9f3aa2b946b75c1994023c0638b4b2168e0",
  },
  {
    path: "static/droidavatar/Droid_Lime_5.jpg",
    sha256: "b5dc475853bc5a24aead17d9031a18c46176e7fc4684975972bd812faaf7d18a",
  },
  {
    path: "static/droidavatar/Droid_Lime_6.jpg",
    sha256: "104b912a3b36f08dbb1657a02e3f44ae741258edaafe0e05cb5203cf5d4b4a15",
  },
  {
    path: "static/droidavatar/Droid_Lime_7.jpg",
    sha256: "130422e7e99cff3cf23e1ab36f53d78ed743f1858d42464499dc2328887c9b62",
  },
  {
    path: "static/droidavatar/Droid_Lime_8.jpg",
    sha256: "6885b1d1a73e738b2a36357bf850ed09d89502be9f07d540671792426150aece",
  },
  {
    path: "static/droidavatar/Droid_Orange_1.jpg",
    sha256: "6c589dede7eca84f2c8a5e3e4b4b339402c0297ae7e15fc8c597ccf039c70d6e",
  },
  {
    path: "static/droidavatar/Droid_Orange_2.jpg",
    sha256: "f888e3d8a78a76291598b3805ccdaaafd4dd1c13e25bf54b5c2e4aa3cc9dbd7f",
  },
  {
    path: "static/droidavatar/Droid_Orange_3.jpg",
    sha256: "bcea1e8b79415ebcbdd12079e96358875ff5db9d6f331707cc8c39a5474f4141",
  },
  {
    path: "static/droidavatar/Droid_Orange_4.jpg",
    sha256: "a33d43ef892bb4929de69cec5192f7c367d68a177087231ab4a138ce712fe2b9",
  },
  {
    path: "static/droidavatar/Droid_Orange_5.jpg",
    sha256: "8a96ce5c287d6b5eb3f2075e30d4b26481288c8229594792e2702e39ac7908e8",
  },
  {
    path: "static/droidavatar/Droid_Orange_6.jpg",
    sha256: "0cbc6f65f75dabade57c46ee37ca1ceb605c8ebed3d93600f6acb6e3821a8bf3",
  },
  {
    path: "static/droidavatar/Droid_Orange_7.jpg",
    sha256: "57cc8f91fe66e68c528bed588358f3e553d7276f2cddbaded5b07959ae5dfa79",
  },
  {
    path: "static/droidavatar/Droid_Orange_8.jpg",
    sha256: "6623a226a564ecdaca6bfad8903eb691c910d5c9794648a0b6484bcfec0f1376",
  },
  {
    path: "static/droidavatar/Droid_Pink_1.jpg",
    sha256: "67bddffc8d6d04619842538ce850bf00fa8fca4c01a3b350eaa2333043a2f4eb",
  },
  {
    path: "static/droidavatar/Droid_Pink_2.jpg",
    sha256: "6ce6a04c7243267fd4a676aac87332fd9789d14ccd993d855c313d6fce731d09",
  },
  {
    path: "static/droidavatar/Droid_Pink_3.jpg",
    sha256: "6429b3361d35a9070732f1efa4f1df52bc6c978cd654e61b713e3c05567e2642",
  },
  {
    path: "static/droidavatar/Droid_Pink_4.jpg",
    sha256: "3e38a03b05bf5429104fbfdf0dae2b2d1708ed0d4754c8df42d160e1db3ca80c",
  },
  {
    path: "static/droidavatar/Droid_Pink_5.jpg",
    sha256: "a5539d0a348f425ca2732b858ab14424329756fd0e7ae0673f3bbaa37bf1ed96",
  },
  {
    path: "static/droidavatar/Droid_Pink_6.jpg",
    sha256: "2b3b0449d2354c514498c071395bbcad91e35a7d565e2f2235f141384db82ca3",
  },
  {
    path: "static/droidavatar/Droid_Pink_7.jpg",
    sha256: "c018498f2d1c7f0858f42ba9eb7436fd2ce38ef98dc89199dc239eb95e704611",
  },
  {
    path: "static/droidavatar/Droid_Pink_8.jpg",
    sha256: "742275be6016fbde802ffcdb6c33772437729f0dd4fa2ca8181a0e218955f1bc",
  },
  {
    path: "static/droidavatar/Droid_Purple_1.jpg",
    sha256: "901055646a17b268ee67713710ea2857af8d687caab06371482c34eb6ac423d7",
  },
  {
    path: "static/droidavatar/Droid_Purple_2.jpg",
    sha256: "9943eb8807242fdcc2200f2613b2b5ac0660d5a763a4de3c0e67edd042c0d30d",
  },
  {
    path: "static/droidavatar/Droid_Purple_3.jpg",
    sha256: "7e3d39d0548f85d491620ef580da0ab8f05205b1ee29ef9ab378593292208ca1",
  },
  {
    path: "static/droidavatar/Droid_Purple_4.jpg",
    sha256: "575e33ab8ea1d566e117cfa62bc7146f0fed93a327069ce37d0a79c7d7d6ba5d",
  },
  {
    path: "static/droidavatar/Droid_Purple_5.jpg",
    sha256: "b23802824f5b92a960304bab6239c7a7a0d75b31bd1325193b57b930d83e096a",
  },
  {
    path: "static/droidavatar/Droid_Purple_6.jpg",
    sha256: "f46cf6ba8095f2cfc157e3bef7d05a88bab0ba5a659d870956cb48b6fdc9e339",
  },
  {
    path: "static/droidavatar/Droid_Purple_7.jpg",
    sha256: "f1d2069e742f1d579b9c982dfab3273ba3b9ffa28822ba09db7574efdddc48f6",
  },
  {
    path: "static/droidavatar/Droid_Purple_8.jpg",
    sha256: "2f1fb024e65b23a738ee5d1236fcbd912e5e4bcb89cdaa45b8fac507f6a1e056",
  },
  {
    path: "static/droidavatar/Droid_Red_1.jpg",
    sha256: "43434eb014e03f82687220ba36556b1555cba089a3dd8e79b30d096c80d9669d",
  },
  {
    path: "static/droidavatar/Droid_Red_2.jpg",
    sha256: "5ca8f8bb6ab19b118d202642140c2fa9312ca7bc054ff7a77355ab4a71f78b87",
  },
  {
    path: "static/droidavatar/Droid_Red_3.jpg",
    sha256: "5dbc4e0f862f7ee1927dd23ad3e1973088445b2a29ffb6e3902172c6c67cdcea",
  },
  {
    path: "static/droidavatar/Droid_Red_4.jpg",
    sha256: "27f71476e3dbba31b085bc7cf42a42e2b1ba6dfad42c7aac6f2720ce376c62b3",
  },
  {
    path: "static/droidavatar/Droid_Red_5.jpg",
    sha256: "9a523bab827139c27ecff3d15a45b27d4eb377f0c0e6af6ba5437b0808a3b203",
  },
  {
    path: "static/droidavatar/Droid_Red_6.jpg",
    sha256: "ae12e04329b0dd729afedf83ea4a35b7cabc5945c2797b7aad237801c1ba8e5d",
  },
  {
    path: "static/droidavatar/Droid_Red_7.jpg",
    sha256: "656de94392b7379c1acdda4e803aa4fe6ad447b62a23ce91010a9d8f95d6bbef",
  },
  {
    path: "static/droidavatar/Droid_Red_8.jpg",
    sha256: "a13a9c413126c7c5800e6262f443a509efbe189f643deb8bbf5d38d81d0bfef3",
  },
  {
    path: "static/droidavatar/Droid_Sky_1.jpg",
    sha256: "b8c5112c8f45203423991e48f5cd3ee1db683a4720a5b55161104089afde6253",
  },
  {
    path: "static/droidavatar/Droid_Sky_2.jpg",
    sha256: "8d70269bfc4bbc730537cb12313a51085fb26f865a91609e19026085597d8e13",
  },
  {
    path: "static/droidavatar/Droid_Sky_3.jpg",
    sha256: "14c0530f343165e9e1cbdb13b0b9ef5e9f2d4220d66f8b2c4e78ee949db2ad30",
  },
  {
    path: "static/droidavatar/Droid_Sky_4.jpg",
    sha256: "be18b40eff0919b1f19800797f5c5a1258f21e1474d3fd78c3b43cfeb240ebbe",
  },
  {
    path: "static/droidavatar/Droid_Sky_5.jpg",
    sha256: "4b6299f0a0254fedfd64e2ee1fcb92b51638743bd763c9dcc4b6823781625061",
  },
  {
    path: "static/droidavatar/Droid_Sky_6.jpg",
    sha256: "b5220326fe0198e0cfbe4f6ffd553572ad805a65e637b04985f9b5328fb4d79e",
  },
  {
    path: "static/droidavatar/Droid_Sky_7.jpg",
    sha256: "615542f009db2a149e41e96f2528a78ff1900e49c4d74bbab1b1f7f9c9bc846d",
  },
  {
    path: "static/droidavatar/Droid_Sky_8.jpg",
    sha256: "5db566020ea386194466d9dddd8b2a93ef39b6384875ae7d027e92e4504dd2fe",
  },
  {
    path: "static/droidavatar/Droid_Teal_1.jpg",
    sha256: "20f1f37adbb2e9155e30f0b8c27b10d8708eea6c82d066c8e710e1606cd9a848",
  },
  {
    path: "static/droidavatar/Droid_Teal_2.jpg",
    sha256: "fa5a4f4de94dc9a3ee71316d00167cabd59554921f5d94da9222fef54d71a382",
  },
  {
    path: "static/droidavatar/Droid_Teal_3.jpg",
    sha256: "540c6eccec0fb3110c9564c1a7186dedeee4a8042c0218209d6ffcc9c9875354",
  },
  {
    path: "static/droidavatar/Droid_Teal_4.jpg",
    sha256: "3e812613792c5d49fdfbd94b2f5481e503867fa68af4685a2e2bc92017df9d4c",
  },
  {
    path: "static/droidavatar/Droid_Teal_5.jpg",
    sha256: "3056358e2f62e2af4344552e8fac8b3fb6dc0ae1017f929879694d678de56a94",
  },
  {
    path: "static/droidavatar/Droid_Teal_6.jpg",
    sha256: "2162271e4aeb7d57a9fe9c0ed05cd0a6ab7309680a72237c04dd496d16f92fa6",
  },
  {
    path: "static/droidavatar/Droid_Teal_7.jpg",
    sha256: "448fec75e9923456b74b34b46f14839dfd4cd1f9d35bf4d944235ee7c3b94b6d",
  },
  {
    path: "static/droidavatar/Droid_Teal_8.jpg",
    sha256: "75e5346d48b2d6d7bc395e2ab6ee95514e33758c7629626cbd048da30d9716f4",
  },
  {
    path: "static/droidavatar/Droid_Yellow_1.jpg",
    sha256: "8b5b5de6a4a944deeb8fde5cc1eb83714e91fd7f6e18753f0bff2c242ececc66",
  },
  {
    path: "static/droidavatar/Droid_Yellow_2.jpg",
    sha256: "e483aa4f88595550e8e33b61c09a74c32eaf1a04d6f5d6d375757d0002144a3e",
  },
  {
    path: "static/droidavatar/Droid_Yellow_3.jpg",
    sha256: "0e4332ad2ca690b63189970aa404242a73a0856664589b54ddd8ea1f8e0d7cd2",
  },
  {
    path: "static/droidavatar/Droid_Yellow_4.jpg",
    sha256: "05898f444d6a98474a59ee220d25ff4aeb4ddee5a817cca4dd416ca188d3602c",
  },
  {
    path: "static/droidavatar/Droid_Yellow_5.jpg",
    sha256: "8745a5e13b3bfe383eb06a11d549bad4bda46acb7b4bc02fc3158f756f47c0fd",
  },
  {
    path: "static/droidavatar/Droid_Yellow_6.jpg",
    sha256: "682eb9f6b01352fdd5256cbeffa3e2df38a14d2dac1649ea47cd08a32ce38de5",
  },
  {
    path: "static/droidavatar/Droid_Yellow_7.jpg",
    sha256: "f4730a009828e5f8476e1a4fd6148eff3056986d967ec5629366ac77f308f122",
  },
  {
    path: "static/droidavatar/Droid_Yellow_8.jpg",
    sha256: "44a70301767cccd0de9eaaf06c76141820af8fb2824c6f37c7fbcc10fa008e35",
  },
  {
    path: "static/spiritavatar/Spirit_Black_1.jpg",
    sha256: "fbd4c545e9ed8d5bbca11c01189b5a8657d47eba2836b301ef453f24004148c7",
  },
  {
    path: "static/spiritavatar/Spirit_Black_2.jpg",
    sha256: "01b4a64f76e59a18127416a2404976b8f8704afdf08e07070bf4847b4ae505f5",
  },
  {
    path: "static/spiritavatar/Spirit_Black_3.jpg",
    sha256: "1d742e5aabdb749ecf4727e227a5eb0f37439fd30efe212e2c300107b3e2ac1b",
  },
  {
    path: "static/spiritavatar/Spirit_Black_4.jpg",
    sha256: "1bff7bb2a6ed152b6c56a81d0f1e0d932ce67324850bc999ec1661d477a57233",
  },
  {
    path: "static/spiritavatar/Spirit_Black_5.jpg",
    sha256: "74e2f6e2debf6b196a316be75e85bd33a5752d68a68760e3312ee5a60c602216",
  },
  {
    path: "static/spiritavatar/Spirit_Black_6.jpg",
    sha256: "434352848a234c4d87b9520f0d6c964fa2aa86158894a40666ef13c0ee82dc34",
  },
  {
    path: "static/spiritavatar/Spirit_Black_7.jpg",
    sha256: "fa1dc6ba37ef134b00615c2742460402fc602d8749fef0086436585b9d18a7cb",
  },
  {
    path: "static/spiritavatar/Spirit_Black_8.jpg",
    sha256: "5ba6b095a0a8b2922f6eb03ca6e2ee51f1308e6783d02ff62be4753e43a53f46",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_1.jpg",
    sha256: "332be7634418d29f8fa5ad10462054f4de871c1baba70c94ac9c6d291c2f461f",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_2.jpg",
    sha256: "d898a2ac23627e9ce0eb403d9322d1181277b2867929bdc61ab3b99034f4f77e",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_3.jpg",
    sha256: "a185c84310726d153cff759bd56c6582cfbf8c8c92e803e146d43678d3be56a7",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_4.jpg",
    sha256: "419cdb5015cf8c1a43ac29921c4989eaa9888e59a2531f50898f8ee5175db262",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_5.jpg",
    sha256: "0845e629dc031da1a7377a8647ad8ab456be07a4a2985e50d9dff4ae43b54334",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_6.jpg",
    sha256: "3a3f88e223a0df5b4b52ef038ee53a268894d0887cbc8c56ddaafb3d15792319",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_7.jpg",
    sha256: "b36f7bee83953ca01e417d7101dbb1182b840985c7b8eb0d03d93da5495afdd9",
  },
  {
    path: "static/spiritavatar/Spirit_Cream_8.jpg",
    sha256: "f1fef50dfa800510f5897314ab080860a67379d3e867c287c01c3ab50b94b981",
  },
  {
    path: "static/spiritavatar/Spirit_Green_1.jpg",
    sha256: "87e697b405a25b214e6c81ea3263dd335ac627e74731c120ff9588c3331249f6",
  },
  {
    path: "static/spiritavatar/Spirit_Green_2.jpg",
    sha256: "353578fb78285c860db037930155fb9fa733e2596497218134f270d4bf5da6c6",
  },
  {
    path: "static/spiritavatar/Spirit_Green_3.jpg",
    sha256: "0c0b45f8a14a54f20803dfc1aec8b6cef04779a583ade481be35bef4156d42ab",
  },
  {
    path: "static/spiritavatar/Spirit_Green_4.jpg",
    sha256: "71c68cf50a315f4b0ebd2a32ccf5afc5f747d1951e401482f60e1d94f38745be",
  },
  {
    path: "static/spiritavatar/Spirit_Green_5.jpg",
    sha256: "bc37c03ff813b2e5ed341a35c9407a34c4689b879827d66edd74beaf8424e424",
  },
  {
    path: "static/spiritavatar/Spirit_Green_6.jpg",
    sha256: "aa214f1a4ca00f299770a04332504c8e2ef5fbd570b15409abc227e561b319c3",
  },
  {
    path: "static/spiritavatar/Spirit_Green_7.jpg",
    sha256: "3a517d4d8ec668ca4dd3d1dbf0003862ef2f2ce47e2fa9b3a3fd43eb3ac90237",
  },
  {
    path: "static/spiritavatar/Spirit_Green_8.jpg",
    sha256: "b06860c014e8b7506468d004fa531cdea2915eb035111f72e9d9de4d2ad5c883",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_1.jpg",
    sha256: "845e740c3deb7f9e80a01cd041ad1a842f54588414cda9fcff2bf6d6e621b89b",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_2.jpg",
    sha256: "c818d5b68bf6aef39fff45d8575cec34589fc8fd9d590c76e559d95579f30638",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_3.jpg",
    sha256: "646da4fe442d7e4c8d2192cea4a5db8d254d0fdaa15d94bb06a229246acc6af3",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_4.jpg",
    sha256: "cf378fc666f6b3aa89b3984f73348ad24213c80f8b93e4d4dd36e3ac02550950",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_5.jpg",
    sha256: "75cf167122eb11f2ac1eb4d9c7553ee304e9c4c797c14da267417b35c693ca19",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_6.jpg",
    sha256: "a1d921a98fb57ef1908ad5047cb71f3a0ff17654a2b52e61372a2a9c352e3567",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_7.jpg",
    sha256: "df780fc640fd3739d61a998eba82aecc731f4899afc6d09cc0e0904a60fc0dc1",
  },
  {
    path: "static/spiritavatar/Spirit_Indigo_8.jpg",
    sha256: "cd80ce79ed62dd1d0734cb83919a3cc478ed93960d1f8b432e8131fa8c9a837f",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_1.jpg",
    sha256: "30a1725ebd4f6670de17ad36901713d3567f1234c7d28fbfa1ac7b729907d257",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_2.jpg",
    sha256: "874ccb1b61587ef7535c333c95f063563fe0d0cad5e8643de695575d31e0b409",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_3.jpg",
    sha256: "6640913eede35593915af8a8b5c283e99985649baf604d1b90e02bcb91b9a321",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_4.jpg",
    sha256: "ecdd72ed7f52ceac8509d5a31f50c9f3aa2b946b75c1994023c0638b4b2168e0",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_5.jpg",
    sha256: "b5dc475853bc5a24aead17d9031a18c46176e7fc4684975972bd812faaf7d18a",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_6.jpg",
    sha256: "104b912a3b36f08dbb1657a02e3f44ae741258edaafe0e05cb5203cf5d4b4a15",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_7.jpg",
    sha256: "130422e7e99cff3cf23e1ab36f53d78ed743f1858d42464499dc2328887c9b62",
  },
  {
    path: "static/spiritavatar/Spirit_Lime_8.jpg",
    sha256: "6885b1d1a73e738b2a36357bf850ed09d89502be9f07d540671792426150aece",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_1.jpg",
    sha256: "6c589dede7eca84f2c8a5e3e4b4b339402c0297ae7e15fc8c597ccf039c70d6e",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_2.jpg",
    sha256: "f888e3d8a78a76291598b3805ccdaaafd4dd1c13e25bf54b5c2e4aa3cc9dbd7f",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_3.jpg",
    sha256: "bcea1e8b79415ebcbdd12079e96358875ff5db9d6f331707cc8c39a5474f4141",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_4.jpg",
    sha256: "a33d43ef892bb4929de69cec5192f7c367d68a177087231ab4a138ce712fe2b9",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_5.jpg",
    sha256: "8a96ce5c287d6b5eb3f2075e30d4b26481288c8229594792e2702e39ac7908e8",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_6.jpg",
    sha256: "0cbc6f65f75dabade57c46ee37ca1ceb605c8ebed3d93600f6acb6e3821a8bf3",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_7.jpg",
    sha256: "57cc8f91fe66e68c528bed588358f3e553d7276f2cddbaded5b07959ae5dfa79",
  },
  {
    path: "static/spiritavatar/Spirit_Orange_8.jpg",
    sha256: "6623a226a564ecdaca6bfad8903eb691c910d5c9794648a0b6484bcfec0f1376",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_1.jpg",
    sha256: "67bddffc8d6d04619842538ce850bf00fa8fca4c01a3b350eaa2333043a2f4eb",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_2.jpg",
    sha256: "6ce6a04c7243267fd4a676aac87332fd9789d14ccd993d855c313d6fce731d09",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_3.jpg",
    sha256: "6429b3361d35a9070732f1efa4f1df52bc6c978cd654e61b713e3c05567e2642",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_4.jpg",
    sha256: "3e38a03b05bf5429104fbfdf0dae2b2d1708ed0d4754c8df42d160e1db3ca80c",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_5.jpg",
    sha256: "a5539d0a348f425ca2732b858ab14424329756fd0e7ae0673f3bbaa37bf1ed96",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_6.jpg",
    sha256: "2b3b0449d2354c514498c071395bbcad91e35a7d565e2f2235f141384db82ca3",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_7.jpg",
    sha256: "c018498f2d1c7f0858f42ba9eb7436fd2ce38ef98dc89199dc239eb95e704611",
  },
  {
    path: "static/spiritavatar/Spirit_Pink_8.jpg",
    sha256: "742275be6016fbde802ffcdb6c33772437729f0dd4fa2ca8181a0e218955f1bc",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_1.jpg",
    sha256: "901055646a17b268ee67713710ea2857af8d687caab06371482c34eb6ac423d7",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_2.jpg",
    sha256: "9943eb8807242fdcc2200f2613b2b5ac0660d5a763a4de3c0e67edd042c0d30d",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_3.jpg",
    sha256: "7e3d39d0548f85d491620ef580da0ab8f05205b1ee29ef9ab378593292208ca1",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_4.jpg",
    sha256: "575e33ab8ea1d566e117cfa62bc7146f0fed93a327069ce37d0a79c7d7d6ba5d",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_5.jpg",
    sha256: "b23802824f5b92a960304bab6239c7a7a0d75b31bd1325193b57b930d83e096a",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_6.jpg",
    sha256: "f46cf6ba8095f2cfc157e3bef7d05a88bab0ba5a659d870956cb48b6fdc9e339",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_7.jpg",
    sha256: "f1d2069e742f1d579b9c982dfab3273ba3b9ffa28822ba09db7574efdddc48f6",
  },
  {
    path: "static/spiritavatar/Spirit_Purple_8.jpg",
    sha256: "2f1fb024e65b23a738ee5d1236fcbd912e5e4bcb89cdaa45b8fac507f6a1e056",
  },
  {
    path: "static/spiritavatar/Spirit_Red_1.jpg",
    sha256: "43434eb014e03f82687220ba36556b1555cba089a3dd8e79b30d096c80d9669d",
  },
  {
    path: "static/spiritavatar/Spirit_Red_2.jpg",
    sha256: "5ca8f8bb6ab19b118d202642140c2fa9312ca7bc054ff7a77355ab4a71f78b87",
  },
  {
    path: "static/spiritavatar/Spirit_Red_3.jpg",
    sha256: "5dbc4e0f862f7ee1927dd23ad3e1973088445b2a29ffb6e3902172c6c67cdcea",
  },
  {
    path: "static/spiritavatar/Spirit_Red_4.jpg",
    sha256: "27f71476e3dbba31b085bc7cf42a42e2b1ba6dfad42c7aac6f2720ce376c62b3",
  },
  {
    path: "static/spiritavatar/Spirit_Red_5.jpg",
    sha256: "9a523bab827139c27ecff3d15a45b27d4eb377f0c0e6af6ba5437b0808a3b203",
  },
  {
    path: "static/spiritavatar/Spirit_Red_6.jpg",
    sha256: "ae12e04329b0dd729afedf83ea4a35b7cabc5945c2797b7aad237801c1ba8e5d",
  },
  {
    path: "static/spiritavatar/Spirit_Red_7.jpg",
    sha256: "656de94392b7379c1acdda4e803aa4fe6ad447b62a23ce91010a9d8f95d6bbef",
  },
  {
    path: "static/spiritavatar/Spirit_Red_8.jpg",
    sha256: "a13a9c413126c7c5800e6262f443a509efbe189f643deb8bbf5d38d81d0bfef3",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_1.jpg",
    sha256: "b8c5112c8f45203423991e48f5cd3ee1db683a4720a5b55161104089afde6253",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_2.jpg",
    sha256: "8d70269bfc4bbc730537cb12313a51085fb26f865a91609e19026085597d8e13",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_3.jpg",
    sha256: "14c0530f343165e9e1cbdb13b0b9ef5e9f2d4220d66f8b2c4e78ee949db2ad30",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_4.jpg",
    sha256: "be18b40eff0919b1f19800797f5c5a1258f21e1474d3fd78c3b43cfeb240ebbe",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_5.jpg",
    sha256: "4b6299f0a0254fedfd64e2ee1fcb92b51638743bd763c9dcc4b6823781625061",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_6.jpg",
    sha256: "b5220326fe0198e0cfbe4f6ffd553572ad805a65e637b04985f9b5328fb4d79e",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_7.jpg",
    sha256: "615542f009db2a149e41e96f2528a78ff1900e49c4d74bbab1b1f7f9c9bc846d",
  },
  {
    path: "static/spiritavatar/Spirit_Sky_8.jpg",
    sha256: "5db566020ea386194466d9dddd8b2a93ef39b6384875ae7d027e92e4504dd2fe",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_1.jpg",
    sha256: "20f1f37adbb2e9155e30f0b8c27b10d8708eea6c82d066c8e710e1606cd9a848",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_2.jpg",
    sha256: "fa5a4f4de94dc9a3ee71316d00167cabd59554921f5d94da9222fef54d71a382",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_3.jpg",
    sha256: "540c6eccec0fb3110c9564c1a7186dedeee4a8042c0218209d6ffcc9c9875354",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_4.jpg",
    sha256: "3e812613792c5d49fdfbd94b2f5481e503867fa68af4685a2e2bc92017df9d4c",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_5.jpg",
    sha256: "3056358e2f62e2af4344552e8fac8b3fb6dc0ae1017f929879694d678de56a94",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_6.jpg",
    sha256: "2162271e4aeb7d57a9fe9c0ed05cd0a6ab7309680a72237c04dd496d16f92fa6",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_7.jpg",
    sha256: "448fec75e9923456b74b34b46f14839dfd4cd1f9d35bf4d944235ee7c3b94b6d",
  },
  {
    path: "static/spiritavatar/Spirit_Teal_8.jpg",
    sha256: "75e5346d48b2d6d7bc395e2ab6ee95514e33758c7629626cbd048da30d9716f4",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_1.jpg",
    sha256: "8b5b5de6a4a944deeb8fde5cc1eb83714e91fd7f6e18753f0bff2c242ececc66",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_2.jpg",
    sha256: "e483aa4f88595550e8e33b61c09a74c32eaf1a04d6f5d6d375757d0002144a3e",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_3.jpg",
    sha256: "0e4332ad2ca690b63189970aa404242a73a0856664589b54ddd8ea1f8e0d7cd2",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_4.jpg",
    sha256: "05898f444d6a98474a59ee220d25ff4aeb4ddee5a817cca4dd416ca188d3602c",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_5.jpg",
    sha256: "8745a5e13b3bfe383eb06a11d549bad4bda46acb7b4bc02fc3158f756f47c0fd",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_6.jpg",
    sha256: "682eb9f6b01352fdd5256cbeffa3e2df38a14d2dac1649ea47cd08a32ce38de5",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_7.jpg",
    sha256: "f4730a009828e5f8476e1a4fd6148eff3056986d967ec5629366ac77f308f122",
  },
  {
    path: "static/spiritavatar/Spirit_Yellow_8.jpg",
    sha256: "44a70301767cccd0de9eaaf06c76141820af8fb2824c6f37c7fbcc10fa008e35",
  },
  {
    path: "static/systemavatar/uday_avatar_full.png",
    sha256: "09c735b2cf4010d57e3b03088f6cd1825f69b898c001755be42ed7a01c548a0b",
  },
  {
    path: "static/systemavatar/uday-deep_avatar_full.png",
    sha256: "c7fba021c10276999206ad1bce37b27f595747fa97ba899bed46945e592c4ec5",
  },
  {
    path: "static/systemavatar/uday-task_avatar_full.png",
    sha256: "487f7b2527f3b858837dd4585ce7da1dca6de2548898702f60834425b75a12f0",
  },
  {
    path: "static/systemavatar/helper_avatar_full.png",
    sha256: "7fbe6ed2f12f5e38dd638fad2339b31eb60dcc4100f1d2528f215317f90ec798",
  },
];

/** sha256 of known upstream-artwork files (initial-commit set + stale live-docroot variants). */
export const KNOWN_UPSTREAM_ARTWORK_HASHES: readonly string[] = [
  "55f19224197ea0a2c40bcb05506f49df6fc0a697447f6d88b41c7eab274ca52c", // init:AppIcon.png
  "f97097e3851f10c30620a37ac7c70a4e741f7dabedbd40b160968f8972252c9d", // init:AppIcon_180.png
  "7e2d50f528c7b440a01968f9e0f62b161ad0fc679d79a5c736c8ae80016192ad", // init:favicon.png
  "9cd1042d06631afda61c9e9e42d38a45fbdb630d86b30ae4fb7ca9de4e00eb72", // init:favicon144.png
  "a170b96088abae65077e4256b323183711e64ed0c33aee506425794a741bd5c9", // init:favicon180.png
  "f827808fc590f5f6f8d91cb93f08a0f2d68ce04022736d40110d1dfef025e514", // init:favicon@2x.png
  "acbf3d57e8af6b576b7585f99827f0b9a08d4988d622512999479991abcade99", // init:favicon@3x.png
  "71b2acf0e904de2b6bfd2b147b4034dd6633b37738503483b689ebc4287f65ed", // init:favicon@4x.png
  "bdabdd192c527d0c0ce231783d49b94f721a648a42fc3cc0750d70ff8043e5c3", // init:local_favicon.png
  "aa32a970baa5bc027d9e6c0c0585d5ecce44b9d184dc96f2a119662813e85d0e", // live/AppIcon.png
  "06e6de2e49af19bb750f49face27694f5ec23b30461a3a26678f16dc4efaf53f", // live/AppIcon_180.png
  "42f8aaee8461b245c27ba33ffc8fae9d1cce7128d9fd4fdc6d6bae450a168c4d", // live/local_favicon.png
  "4c7d80d537c8d66533349b96831fbeea472f7bfece6c4941371ba0587b2a707b", // live/UdayHorizontalIcon.png
];

export type ProtectedAssetViolation = {
  path: string;
  kind: "missing" | "changed";
  expected?: string;
  actual?: string;
};

/** Verifies every pinned asset under a public root (front or marketing). */
export function verifyProtectedAssets(
  publicRoot: string
): ProtectedAssetViolation[] {
  const violations: ProtectedAssetViolation[] = [];
  for (const pin of PROTECTED_ICON_ASSETS) {
    const abs = path.join(publicRoot, pin.path);
    if (!fs.existsSync(abs)) {
      violations.push({ path: pin.path, kind: "missing" });
      continue;
    }
    const actual = createHash("sha256")
      .update(fs.readFileSync(abs))
      .digest("hex");
    if (actual !== pin.sha256) {
      violations.push({
        path: pin.path,
        kind: "changed",
        expected: pin.sha256,
        actual,
      });
    }
  }
  return violations;
}

/** Finds any file under a root whose bytes exactly match known upstream artwork. */
export function findUpstreamArtwork(
  root: string
): { path: string; hash: string }[] {
  const hits: { path: string; hash: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") {
        continue;
      }
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      const hash = createHash("sha256")
        .update(fs.readFileSync(abs))
        .digest("hex");
      if (KNOWN_UPSTREAM_ARTWORK_HASHES.includes(hash)) {
        hits.push({ path: abs, hash });
      }
    }
  };
  walk(root);
  return hits;
}
