(function () {
    const terms = {
        version: "2026-12-04",
        sections: [
            ["Responsible Use", "Responsableng Paggamit",
                "You must be at least 18 years old and provide accurate registration information. Submit truthful complaints. Do not submit false or prank reports, threats, harassment, or unnecessary private information about other people.",
                "Dapat ay hindi bababa sa 18 taong gulang ka at magbigay ng wastong impormasyon sa pagpaparehistro. Magsumite ng totoong reklamo. Huwag magsumite ng huwad o birong ulat, pagbabanta, pangha-harass, o hindi kailangang pribadong impormasyon ng ibang tao."],
            ["Account Security", "Seguridad ng Account",
                "Keep your passcode and verification codes private. Barangay administrators may restrict access to resident accounts. The system uses resident information to process registrations, reports, and communications with the dispatcher.",
                "Panatilihing pribado ang iyong passcode at mga verification code. Maaaring paghigpitan ng mga administrador ng barangay ang access ng account. Ginagamit ng sistema ang impormasyon ng residente sa pagpaparehistro, pagproseso ng ulat, at pakikipag-ugnayan sa dispatcher."],
            ["Report Handling", "Pagproseso ng Ulat",
                "Use the conversation to communicate with the dispatcher. Status updates appear in the app and may be sent through your chosen SMS or email follow-up. Removing a conversation or report from your view does not erase barangay records. For immediate danger, contact the appropriate emergency responders directly.",
                "Gamitin ang pag-uusap para makipag-ugnayan sa dispatcher. Makikita ang mga update sa app at maaaring ipadala sa napili mong SMS o email. Ang pagtanggal ng pag-uusap o ulat sa iyong view ay hindi nagbubura ng rekord ng barangay. Kung may agarang panganib, direktang makipag-ugnayan sa nararapat na emergency responders."]
        ]
    };
    if (typeof module === "object" && module.exports) module.exports = terms;
    else window.SagipTerms = terms;
})();
