const template = `

  <style>
  
    :host { 
		background: url(../resources/img/avatar.png);
		background-color: var(--aw-bg-3);
		background-repeat: no-repeat !important;
		background-size: cover !important;
		background-position: center !important;
		width: 96px;
		height: 96px; 
		border: solid var(--aw-gold) 2px;
		margin: 10px;
		box-shadow: var(--aw-shadow);
    }
    
    :host(:hover) {
		cursor: pointer;
		box-shadow: var(--aw-glow-gold);
		color: var(--aw-text);
	}
    
    :host(.round) {
		border-radius: 50%;
    }
  
  </style>

`;

module.exports = { template };
